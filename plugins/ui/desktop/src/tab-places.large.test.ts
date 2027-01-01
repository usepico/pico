// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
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
  "Files: [log](harbor.txt) [notes](notes.md) [page-a](a.html) [page-b](b.html) [other](other.txt)";

const demoHome = Effect.gen(function* () {
  const home = yield* picoHomeWith("");
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  yield* Effect.promise(async () => {
    await mkdir(project, { recursive: true });
    await writeFile(`${project}/harbor.txt`, lines);
    await writeFile(`${project}/other.txt`, lines.replaceAll("harbor", "dock"));
    await writeFile(`${project}/notes.md`, `# Harbor notes\n\n${paragraphs}`);
    await writeFile(`${project}/a.html`, tall("Page A"));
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
  const link = (name: string) => replyShowing(window).getByRole("link", { name, exact: true });
  // A plain click shows the file in the tab that shows a file, a click with the modifier in a tab of its own.
  const open = (window: Window, name: string, title: string, beside = true) =>
    Effect.gen(function* () {
      yield* promise(() => tabTitled(window, "first").click());
      yield* promise(() => link(name).click(beside ? { modifiers: ["ControlOrMeta"] } : {}));
      yield* settled(panels(window), (shown) => shown.some((each) => each.includes(`${title} *`)));
      yield* promise(() => viewOf(window, title).ready());
    });
  const reload = (window: Window) =>
    Effect.gen(function* () {
      yield* promise(() => window.page.reload());
      yield* settled(panels(window), (shown) => shown.length === 2);
    });
  return { ...demo, window, launch, link, open, reload, release };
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
});
