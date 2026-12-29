// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

const lines = Array.from({ length: 200 }, (_, at) => `line ${at + 1}`).join("\n");

const reply = [
  "Links:",
  "[app](src/app.ts:12) [range](src/app.ts:62-72) [home](~/notes.md) [abs](ABS/a.txt)",
  "[dir](src) [escaped](my%20file.md) [bare](app.ts:12) [web](https://example.com/)",
  "- item [in list](a.txt)",
  "> quote [in quote](a.txt)",
  "| h |\n|---|\n| [in table](a.txt) |",
].join("\n\n");

const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* Effect.promise(async () => {
      await mkdir(`${project}/src`, { recursive: true });
      await writeFile(`${project}/src/app.ts`, lines);
      await writeFile(`${project}/app.ts`, lines);
      await writeFile(`${project}/a.txt`, "a");
      await writeFile(`${project}/my file.md`, "m");
      await writeFile(`${home.dir}/notes.md`, "n");
    });
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
    const text = reply.replace("ABS", project);
    const send = script("pico/loop/send", { session: s1, id: inputId(), text: saying(text) });
    return { home, project, send };
  });

const launch = (home: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

const replyShowing = (window: Window) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > div > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: "Links:" })
    .last();

const openReply = (window: Window, send: Effect.Effect<unknown>) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() =>
      conversationOf(window).getByText(replyTo("first")).waitFor({ timeout: 5_000 }),
    );
    yield* send;
    yield* promise(() => replyShowing(window).waitFor({ timeout: 10_000 }));
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("path links of a reply in the desktop window", (it) => {
  it.effect(
    "open a file or folder in a FilePage at its line, in the place of the open page with a click and beside it with Mod, and leave a web link as it was",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openReply(window, send);
        const row = replyShowing(window);
        const link = (name: string) => row.getByRole("link", { name, exact: true });
        yield* promise(() => link("app").waitFor({ timeout: 10_000 }));
        const lineMark = window.page.locator("[data-lines]");

        yield* promise(() => link("app").click());
        yield* settled(panels(window), (shown) => shown.flat().includes("app.ts *"));
        yield* promise(() => lineMark.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => lineMark.getAttribute("data-lines"))).toBe("12");
        console.warn(`after the first click: ${JSON.stringify(yield* panels(window))}`);

        yield* promise(() => link("range").click());
        yield* settled(
          promise(() => lineMark.getAttribute("data-lines")),
          (lines) => lines === "62-72",
        );
        console.warn(`after the second click: ${JSON.stringify(yield* panels(window))}`);

        yield* promise(() => link("dir").click({ modifiers: ["ControlOrMeta"] }));
        yield* settled(panels(window), (shown) =>
          shown.flat().some((tab) => tab.startsWith("src")),
        );
        console.warn(`after Mod-click: ${JSON.stringify(yield* panels(window))}`);

        yield* promise(() => link("bare").focus());
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* settled(
          promise(() => lineMark.getAttribute("data-lines")),
          (lines) => lines === "12",
        );
        console.warn(`after Enter: ${JSON.stringify(yield* panels(window))}`);

        for (const name of ["home", "abs", "escaped", "in list", "in quote", "in table"]) {
          yield* promise(() => link(name).click());
        }
        console.warn(`after the others: ${JSON.stringify(yield* panels(window))}`);

        const web = row.getByRole("link", { name: "web" });
        expect(yield* promise(() => web.count())).toBe(0);
        expect(
          yield* promise(() => row.locator('a[href="https://example.com/"]').getAttribute("role")),
        ).toBeNull();
      }).pipe(Effect.scoped),
    180_000,
  );
});
