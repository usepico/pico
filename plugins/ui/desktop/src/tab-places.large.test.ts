// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { openFromMenu, openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { storedRows } from "../test/stored-places.ts";
import { embedPlugin, setup as htmlSetup } from "../test/html-ui-window.ts";
import { written } from "../test/user-plugins.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

const lines = Array.from({ length: 400 }, (_, at) => `line ${at + 1} of the harbor log`).join("\n");
const paragraphs = Array.from(
  { length: 150 },
  (_, at) => `Paragraph ${at + 1} of the harbor notes.`,
).join("\n\n");
const tall = (title: string) =>
  `<h1>${title}</h1><div style="height:3000px;background:#abc"></div><p id="end">The end of ${title}</p>`;

const reply =
  'Files: [log](harbor.txt) [notes](notes.md) [page-a](a.html) [page-b](b.html) [other](other.txt) [line](harbor.txt:300)\n\n```html\n<div style="height:2500px">reply page</div><p id="end">reply end</p>\n```';

const placesPlugin = {
  "package.json": JSON.stringify({
    name: "@me/places",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/places", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Feature from "effect/ui/Feature";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { TabPlace, UiPlugin } from "@usepico/ui/client";

class Panel extends Feature.Service<Panel>()("me/places/panel", { props: Schema.Struct({}) }) {}

const Message = UiSchema.TaggedEnum({ Read: { text: Schema.String }, Press: {} });

const Keep = Command.make("me/places/Keep", { args: { n: Schema.Int } }, ({ n }) =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    yield* place.keep({ row: n });
    return Message.Read({ text: "kept" });
  }),
);

const View = Html.component({
  name: "PlacesPanel",
  props: Panel.props,
  model: Schema.Struct({ text: Schema.String }),
  message: Message,
}).make({
  init: () => ({ text: "loading" }),
  update: {
    Read: ($, { text }) => $.evolve({ text: () => text }),
    Press: ($) => $.run(Keep.make({ n: 7 })),
  },
  subscriptions: () => [
    Subscription.make("last", [], () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const last = yield* (yield* TabPlace).last;
          return Stream.make(Message.Read({ text: JSON.stringify(last) }));
        }),
      ),
    ),
  ],
  view: (h, model) =>
    h.section.attr("aria-label", "Places").children(
      h.p.attr("data-testid", "last").children(model.text),
      h.button.attr("type", "button").on("click", Message.Press()).children("Keep row 7"),
    ),
});

export default UiPlugin.define(UiPlugin.api("me/places", { features: [Panel] }), {
  features: Panel.toLayer(View),
  tabs: [Panel],
});
`,
};

const demoHome = Effect.gen(function* () {
  const home = yield* picoHomeWith("");
  yield* written(home.home, "places", placesPlugin);
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  yield* Effect.promise(async () => {
    await mkdir(project, { recursive: true });
    await writeFile(`${project}/harbor.txt`, lines);
    await writeFile(`${project}/other.txt`, lines.replaceAll("harbor", "dock"));
    await writeFile(`${project}/notes.md`, `# Harbor notes\n\n${paragraphs}`);
    await writeFile(`${project}/a.html`, tall("Page A"));
    await writeFile(`${project}/short.txt`, "one line");
    await writeFile(`${project}/b.html`, tall("Page B"));
  });
  const { id } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: s1, cwd: project, model });
  yield* script("pico/workspaces/open", { workspace: id, session: s1 });
  yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
  const send = script("pico/loop/send", { session: s1, id: inputId(), text: saying(reply) });
  return { home, project, daemon, send };
});

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

const replyShowing = (window: Window) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > div > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: "Files:" })
    .last();

const body = (window: Window, name: string) =>
  window.page.locator(`[role=region][tabindex="0"][aria-label="${name}"]:visible`);

const frame = (window: Window, title: string) =>
  window.page.frameLocator(`iframe[title="${title}"]:not([inert])`);

const tabTitled = (window: Window, title: string) =>
  window.page.getByRole("tab", { name: title, exact: true });

// A view of a file by its name: a text or markdown body scrolls itself, an HTML page scrolls in its frame.
const viewOf = (window: Window, name: string) =>
  name.endsWith(".html")
    ? {
        wheelAt: () => window.page.locator(`iframe[title="${name}"]:not([inert])`),
        top: () =>
          frame(window, name)
            .locator("html")
            .evaluate(() => scrollY),
        ready: () => frame(window, name).locator("#end").waitFor({ timeout: 20_000 }),
      }
    : {
        wheelAt: () => body(window, name),
        top: () => body(window, name).evaluate((each) => each.scrollTop),
        ready: () =>
          body(window, name)
            .locator("text=" + (name === "notes.md" ? "Paragraph 150" : "line 400"))
            .waitFor({ timeout: 20_000 }),
      };

const wheelBy = (window: Window, name: string, delta: number) =>
  promise(async () => {
    const box = await viewOf(window, name).wheelAt().boundingBox();
    if (box === null) throw new Error(`${name} has no box`);
    await window.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await window.page.mouse.wheel(0, delta);
  });

const topOf = (window: Window, name: string) => promise(() => viewOf(window, name).top());

const scrolledTo = (window: Window, name: string, wanted: number) =>
  settled(topOf(window, name), (top) => Math.abs(top - wanted) <= 2, "20 seconds");

const setup = Effect.gen(function* () {
  const demo = yield* demoHome;
  const userData = yield* tempDir;
  const userHome = yield* tempDir;
  const release = yield* BuiltApp;
  const launch = () =>
    openApp(release, {
      userData,
      args: ["--home", demo.home.home],
      env: envWith(userHome),
    });
  const window = yield* launch();
  yield* settled(panels(window), (shown) => shown.length === 1);
  yield* openFromTree(window, s1);
  yield* promise(() =>
    conversationOf(window).getByText(replyTo("first")).waitFor({ timeout: 5_000 }),
  );
  yield* demo.send;
  yield* promise(() => replyShowing(window).waitFor({ timeout: 10_000 }));
  const link = (on: Window, name: string) =>
    replyShowing(on).getByRole("link", { name, exact: true });
  // A plain click shows the file in the tab that shows a file, a click with the modifier in a tab of its own.
  const open = (window: Window, name: string, title: string, beside = true) =>
    Effect.gen(function* () {
      yield* promise(() => tabTitled(window, "first").click());
      yield* promise(() =>
        link(window, name).click(beside ? { modifiers: ["ControlOrMeta"] } : {}),
      );
      yield* settled(panels(window), (shown) => shown.some((each) => each.includes(`${title} *`)));
      yield* promise(() => viewOf(window, title).ready());
    });
  const reload = (window: Window) =>
    Effect.gen(function* () {
      yield* promise(() => window.page.reload());
      yield* settled(panels(window), (shown) => shown.length === 2);
    });
  return { ...demo, window, launch, link, open, reload, release, userData };
});

const kinds = [
  ["harbor.txt", "harbor.txt"],
  ["notes.md", "notes.md"],
  ["page-a", "a.html"],
] as const;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab that shows a file in the desktop window", (it) => {
  it.effect(
    "comes back where its reader left it after a reload, for text, markdown and an HTML page",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        for (const [link, title] of kinds) {
          yield* open(
            window,
            link === "harbor.txt" ? "log" : link === "notes.md" ? "notes" : link,
            title,
          );
          yield* wheelBy(window, title, 900);
          yield* settled(topOf(window, title), (top) => top > 500, "20 seconds");
        }
        const before: Record<string, number> = {};
        for (const [, title] of kinds) {
          yield* promise(() => tabTitled(window, title).click());
          before[title] = yield* topOf(window, title);
        }
        yield* Effect.sleep("1 second");
        yield* reload(window);
        for (const [, title] of kinds) {
          yield* promise(() => tabTitled(window, title).click());
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, before[title] ?? -1);
        }
        expect(before["harbor.txt"]).toBeGreaterThan(500);
      }).pipe(Effect.scoped),
    400_000,
  );

  const linkOf = (title: string) =>
    title === "harbor.txt" ? "log" : title === "notes.md" ? "notes" : "page-a";

  const scrollAll = (
    window: Window,
    open: (w: Window, l: string, t: string) => Effect.Effect<void, unknown, never>,
  ) =>
    Effect.gen(function* () {
      const places: Record<string, number> = {};
      for (const [, title] of kinds) {
        yield* open(window, linkOf(title), title);
        yield* wheelBy(window, title, 900);
        yield* settled(topOf(window, title), (top) => top > 500, "20 seconds");
        places[title] = yield* topOf(window, title);
      }
      return places;
    });

  const allAt = (window: Window, places: Record<string, number>) =>
    Effect.gen(function* () {
      for (const [, title] of kinds) {
        yield* promise(() => tabTitled(window, title).click());
        yield* promise(() => viewOf(window, title).ready());
        yield* scrolledTo(window, title, places[title] ?? -1);
      }
    });

  it.effect(
    "comes back where its reader left it after the app quit and started again on the same data",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, userData } = yield* setup;
        const places = yield* scrollAll(window, open);
        yield* quit(window);
        const rows = yield* storedRows(userData);
        expect(rows.length).toBeGreaterThanOrEqual(3);
        const again = yield* launch();
        yield* settled(panels(again), (shown) => shown.length === 2);
        yield* allAt(again, places);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the last place, not an older one, when the window reloads as the scroll is on its way",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "log", "harbor.txt");
        let old = 0;
        for (let round = 0; round < 5; round++) {
          yield* wheelBy(window, "harbor.txt", 300);
          yield* settled(topOf(window, "harbor.txt"), (top) => top >= old + 299, "20 seconds");
          yield* Effect.sleep("1 second");
          old = yield* topOf(window, "harbor.txt");
          yield* wheelBy(window, "harbor.txt", 400);
          const seen = yield* promise(() =>
            viewOf(window, "harbor.txt")
              .wheelAt()
              .evaluate(
                (each, before) =>
                  new Promise<number>((resolve) => {
                    const look = () =>
                      each.scrollTop > before + 50
                        ? resolve(each.scrollTop)
                        : requestAnimationFrame(look);
                    look();
                  }),
                old,
              ),
          );
          yield* Effect.promise(() => window.page.reload());
          yield* settled(panels(window), (shown) => shown.length === 2);
          yield* promise(() => viewOf(window, "harbor.txt").ready());
          const after = yield* topOf(window, "harbor.txt");
          expect(after, `round ${round}: seen ${seen}, old ${old}`).toBeGreaterThanOrEqual(
            seen - 2,
          );
          old = after;
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps a place for each file that a tab shows, and for a tab moved to a new Space",
    () =>
      Effect.gen(function* () {
        const { window, open, link } = yield* setup;
        yield* open(window, "page-a", "a.html");
        yield* wheelBy(window, "a.html", 900);
        yield* settled(topOf(window, "a.html"), (top) => top > 500, "20 seconds");
        const a = yield* topOf(window, "a.html");
        yield* open(window, "page-b", "b.html", false);
        yield* wheelBy(window, "b.html", 300);
        yield* settled(topOf(window, "b.html"), (top) => top > 200, "20 seconds");
        const b = yield* topOf(window, "b.html");
        yield* open(window, "page-a", "a.html", false);
        yield* scrolledTo(window, "a.html", a);
        yield* open(window, "page-b", "b.html", false);
        yield* scrolledTo(window, "b.html", b);
        void link;
        yield* promise(async () => {
          await tabTitled(window, "b.html").click({ button: "right" });
          await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
        });
        yield* promise(() => viewOf(window, "b.html").ready());
        yield* scrolledTo(window, "b.html", b);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "ends a closed tab's place, and brings it back with Reopen closed tab",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "harbor.txt");
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* open(window, "log", "harbor.txt");
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const second = yield* topOf(window, "harbor.txt");
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* promise(async () => {
          await tabTitled(window, "first").click({ button: "right" });
          await window.page.locator(".pico-menu").getByText("Reopen closed tab").click();
        });
        yield* promise(() => viewOf(window, "harbor.txt").ready());
        yield* scrolledTo(window, "harbor.txt", second);
        expect(place).toBeGreaterThan(500);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the places of a text, a markdown and an HTML tab that move to a new Space, and of a Space that was closed and reopened",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        const places = yield* scrollAll(window, open);
        for (const [, title] of kinds) {
          yield* promise(() =>
            window.page.locator(".pico-space-title", { hasText: /^Space 1$/u }).click(),
          );
          yield* promise(async () => {
            await tabTitled(window, title).click({ button: "right" });
            await window.page.locator(".pico-menu").getByText("New Space", { exact: true }).click();
          });
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, places[title] ?? -1);
        }
        yield* promise(async () => {
          const current = await window.page
            .locator('.pico-space-title[aria-pressed="true"]')
            .innerText();
          await window.page
            .getByRole("button", { name: `Close ${current}`, exact: true })
            .click({ force: true });
        });
        yield* promise(() =>
          window.page.getByRole("button", { name: "Reopen", exact: true }).click(),
        );
        yield* promise(() => viewOf(window, "a.html").ready());
        yield* scrolledTo(window, "a.html", places["a.html"] ?? -1);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "goes to a clicked line, also in a tab that shows the file, and then to where its reader scrolled",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        yield* open(window, "other", "other.txt");
        yield* promise(() => tabTitled(window, "first").click());
        const click = () =>
          Effect.gen(function* () {
            yield* promise(() => tabTitled(window, "first").click());
            yield* promise(() =>
              replyShowing(window).getByRole("link", { name: "line", exact: true }).click(),
            );
          });
        const inView = () =>
          promise(() =>
            body(window, "harbor.txt").evaluate((scroller) => {
              const mark = scroller.querySelector('[data-lines="300-300"]');
              if (mark === null) return false;
              const [from, to] = [mark.getBoundingClientRect(), scroller.getBoundingClientRect()];
              return from.top >= to.top && from.bottom <= to.bottom;
            }),
          );
        yield* click();
        yield* settled(panels(window), (shown) =>
          shown.some((each) => each.includes("harbor.txt *")),
        );
        yield* settled(inView(), Boolean, "20 seconds");
        yield* wheelBy(window, "harbor.txt", -20_000);
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* Effect.sleep("1 second");
        yield* reload(window);
        yield* promise(() => viewOf(window, "harbor.txt").ready());
        yield* scrolledTo(window, "harbor.txt", 0);
        yield* click();
        yield* settled(inView(), Boolean, "20 seconds");
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "shows the end of a file that got shorter while the app was closed, keeps the place for when it grows, and shows the same line when lines were added below",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, project } = yield* setup;
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "harbor.txt");
        yield* quit(window);
        const file = `${project}/harbor.txt`;
        yield* Effect.promise(() => writeFile(file, lines.split("\n").slice(0, 60).join("\n")));
        const shorter = yield* launch();
        yield* settled(panels(shorter), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(shorter, "harbor.txt").click());
        yield* promise(() => body(shorter, "harbor.txt").locator("text=line 60 ").waitFor());
        yield* settled(
          promise(() =>
            body(shorter, "harbor.txt").evaluate(
              (each) => each.scrollHeight - each.clientHeight - each.scrollTop,
            ),
          ),
          (left) => Math.abs(left) <= 2,
          "20 seconds",
        );
        expect(yield* promise(() => shorter.page.getByText("could not be read").count())).toBe(0);
        yield* quit(shorter);
        yield* Effect.promise(() =>
          writeFile(file, `${lines}\n${lines.replaceAll("harbor", "pier")}`),
        );
        const longer = yield* launch();
        yield* settled(panels(longer), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(longer, "harbor.txt").click());
        yield* promise(() =>
          body(longer, "harbor.txt").locator("text=line 400 of the pier log").waitFor(),
        );
        yield* scrolledTo(longer, "harbor.txt", place);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "lets a user plugin keep a place of its own tab through the service, and read it after a reload",
    () =>
      Effect.gen(function* () {
        const { window, reload } = yield* setup;
        yield* openFromMenu(window, 0, "me/places/panel");
        const last = window.page.getByTestId("last");
        yield* settled(
          promise(() => last.innerText()),
          (text) => text === "null",
          "20 seconds",
        );
        yield* promise(() => window.page.getByRole("button", { name: "Keep row 7" }).click());
        yield* settled(
          promise(() => last.innerText()),
          (text) => text === "kept",
          "20 seconds",
        );
        yield* reload(window);
        yield* settled(
          promise(() => window.page.getByTestId("last").innerText()),
          (text) => text === '{"row":7}',
          "20 seconds",
        );
      }).pipe(Effect.scoped),
    400_000,
  );
  it.effect(
    "keeps where its reader scrolled to, not where a script of the page or of the window put it",
    () =>
      Effect.gen(function* () {
        const { window, open, reload } = yield* setup;
        for (const [link, title] of [
          ["log", "harbor.txt"],
          ["page-a", "a.html"],
        ] as const) {
          yield* open(window, link, title);
          yield* wheelBy(window, title, 900);
          yield* settled(topOf(window, title), (top) => top > 500, "20 seconds");
          const place = yield* topOf(window, title);
          yield* Effect.sleep("1 second");
          yield* promise(() =>
            title === "a.html"
              ? frame(window, title)
                  .locator("html")
                  .evaluate(() => scrollTo(0, 300))
              : body(window, title).evaluate((each) => void (each.scrollTop = 300)),
          );
          yield* scrolledTo(window, title, 300);
          yield* Effect.sleep("1 second");
          yield* reload(window);
          yield* promise(() => tabTitled(window, title).click());
          yield* promise(() => viewOf(window, title).ready());
          yield* scrolledTo(window, title, place);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the place of a rendered markdown file apart from the place of its source",
    () =>
      Effect.gen(function* () {
        const { window, open } = yield* setup;
        yield* open(window, "notes", "notes.md");
        yield* wheelBy(window, "notes.md", 900);
        yield* settled(topOf(window, "notes.md"), (top) => top > 500, "20 seconds");
        const rendered = yield* topOf(window, "notes.md");
        const radio = (name: string) =>
          window.page.getByRole("radiogroup", { name: "Shown by" }).getByRole("radio", { name });
        yield* promise(() => radio("pico/files-ui").click());
        yield* promise(() => body(window, "notes.md").locator("text=Harbor notes").waitFor());
        yield* scrolledTo(window, "notes.md", 0);
        yield* promise(() => radio("pico/markdown-preview").click());
        yield* scrolledTo(window, "notes.md", rendered);
      }).pipe(Effect.scoped),
    400_000,
  );
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab id that a restart gives again", (it) => {
  it.effect(
    "opens the file at the top, though the closed tab it is named after was scrolled down",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, link } = yield* setup;
        const idOf = (on: Window) =>
          promise(() =>
            body(on, "harbor.txt").evaluate((each) =>
              each.closest(".pico-tab")?.getAttribute("data-tab"),
            ),
          );
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const closed = yield* idOf(window);
        yield* promise(() => tabTitled(window, "harbor.txt").click({ button: "middle" }));
        yield* Effect.sleep("1 second");
        yield* quit(window);
        const again = yield* launch();
        yield* settled(panels(again), (shown) => shown.length >= 1);
        yield* promise(() => tabTitled(again, "first").click());
        yield* promise(() => link(again, "log").click({ modifiers: ["ControlOrMeta"] }));
        yield* promise(() => viewOf(again, "harbor.txt").ready());
        expect(yield* idOf(again)).toBe(closed);
        yield* scrolledTo(again, "harbor.txt", 0);
      }).pipe(Effect.scoped),
    400_000,
  );
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a page that a plugin shows in its own tab", (it) => {
  it.effect(
    "changes no row when its reader scrolls it inside its frame",
    () =>
      Effect.gen(function* () {
        const { window, frame, userData } = yield* htmlSetup("", {}, embedPlugin);
        yield* openFromMenu(window, 0, "me/embed/panel");
        const tall = frame("tall");
        yield* promise(() => tall.locator("#tall").waitFor({ timeout: 20_000 }));
        const box = yield* promise(() =>
          window.page.locator('iframe[title="tall"]:not([inert])').boundingBox(),
        );
        yield* promise(async () => {
          await window.page.mouse.move((box?.x ?? 0) + 20, (box?.y ?? 0) + 20);
          await window.page.mouse.wheel(0, 600);
        });
        yield* settled(
          promise(() => tall.locator("html").evaluate(() => scrollY)),
          (top) => top > 300,
          "20 seconds",
        );
        yield* Effect.sleep("1 second");
        yield* quit(window);
        expect(yield* storedRows(userData)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    400_000,
  );
});
