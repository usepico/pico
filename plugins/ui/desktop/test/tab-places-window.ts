// @effect-diagnostics nodeBuiltinImport:off
import * as Effect from "effect/Effect";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { written } from "./user-plugins.ts";
import { picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "./pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

export const lines = Array.from(
  { length: 400 },
  (_, at) => `line ${at + 1} of the harbor log`,
).join("\n");
const paragraphs = Array.from(
  { length: 150 },
  (_, at) => `Paragraph ${at + 1} of the harbor notes.`,
).join("\n\n");
const tall = (title: string) =>
  `<h1>${title}</h1><div style="height:3000px;background:#abc"></div><p id="end">The end of ${title}</p>`;

const reply =
  'Files: [log](harbor.txt) [notes](notes.md) [page-a](a.html) [page-b](b.html) [other](other.txt) [line](harbor.txt:300) [script](script.html) [slow](slow.html) [grows](grows.html) [halves](halves.html) [ends](ends.html) [overflow](overflow.html) [paper](paper.pdf) [leaflet](leaflet.pdf)\n\n```html\n<div style="height:2500px">reply page</div><p id="end">reply end</p>\n```';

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

export const Message = UiSchema.TaggedEnum({ Read: { text: Schema.String }, Press: {} });

export const Keep = Command.make("me/places/Keep", { args: { n: Schema.Int } }, ({ n }) =>
  Effect.gen(function* () {
    const place = yield* TabPlace;
    yield* place.keep({ row: n });
    return Message.Read({ text: "kept" });
  }),
);

export const View = Html.component({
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
    await writeFile(
      `${project}/script.html`,
      `${tall("Script page")}<script>scrollTo(0, 300)</script>`,
    );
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

export const replyShowing = (window: Window) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > div > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: "Files:" });

export const body = (window: Window, name: string) =>
  window.page.locator(`[role=region][tabindex="0"][aria-label="${name}"]:visible`);

export const frame = (window: Window, title: string) =>
  window.page.frameLocator(`iframe[title="${title}"]:not([inert])`);

export const tabTitled = (window: Window, title: string) =>
  window.page.getByRole("tab", { name: title, exact: true });

// A view of a file by its name: a text or markdown body scrolls itself, an HTML page scrolls in its frame.
export const viewOf = (window: Window, name: string) =>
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
          name.endsWith(".pdf")
            ? body(window, name).evaluate(
                (view) =>
                  new Promise<void>((resolve) => {
                    const look = () =>
                      view.querySelector("canvas") === null
                        ? requestAnimationFrame(look)
                        : resolve();
                    look();
                  }),
              )
            : body(window, name)
                .locator("text=" + (name === "notes.md" ? "Paragraph 150" : "line 400"))
                .waitFor({ timeout: 20_000 }),
      };

export const wheelBy = (window: Window, name: string, delta: number) =>
  promise(async () => {
    const box = await viewOf(window, name).wheelAt().boundingBox();
    if (box === null) throw new Error(`${name} has no box`);
    await window.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await window.page.mouse.wheel(0, delta);
  });

export const topOf = (window: Window, name: string) => promise(() => viewOf(window, name).top());

export const scrolledTo = (window: Window, name: string, wanted: number) =>
  settled(topOf(window, name), (top) => Math.abs(top - wanted) <= 2, "20 seconds");

export const setup = Effect.gen(function* () {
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

export const kinds = [
  ["harbor.txt", "harbor.txt"],
  ["notes.md", "notes.md"],
  ["page-a", "a.html"],
] as const;
