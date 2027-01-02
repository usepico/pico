// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { readFile, writeFile as writeText } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled, statusOf } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

const filler = Array.from({ length: 120 }, (_, at) => `Paragraph ${at + 1} of the readme.`).join(
  "\n\n",
);

const readme = [
  "# Readme title",
  "| name | size |\n|---|--:|\n| a | 1 |",
  "- [x] done task\n- [ ] open task",
  "```ts\nconst n: number = 1\n```",
  "```mermaid\nflowchart TD\n  A[Start] --> B[Done]\n```",
  "```tree\n- src\n  - a.ts\n```",
  filler,
].join("\n\n");

const mebibyte = 1_048_576;
const lastShown = "Last paragraph before the cut";
const firstCut = "First paragraph after the cut";
const bigFile = (() => {
  const head = `# Big heading\n\n${"A paragraph of the big file.\n\n".repeat(30_000)}`;
  const closing = `${lastShown}\n\n`;
  const gap = mebibyte - head.length - closing.length;
  return `${head}${"y".repeat(gap - 2)}\n\n${closing}${firstCut}\n\n${"A paragraph after.\n\n".repeat(1000)}`;
})();

const reply = [
  "Files:",
  "[readme](README.md) [notes](NOTES.MD) [mark](a.markdown) [txt](a.txt) [mdx](a.mdx) [docs](docs.md)",
  "[guide](docs/guide.md) [home](~/notes.md) [empty](empty.md) [big](big.md)",
].join("\n\n");

const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* Effect.promise(async () => {
      await mkdir(`${project}/docs.md`, { recursive: true });
      await mkdir(`${project}/docs`, { recursive: true });
      await mkdir(`${project}/src`, { recursive: true });
      await writeFile(`${project}/docs.md/inner.txt`, "inner");
      await writeFile(`${project}/README.md`, readme);
      await writeFile(`${project}/NOTES.MD`, "# Upper notes");
      await writeFile(`${project}/a.markdown`, "# Long extension");
      await writeFile(`${project}/a.txt`, "# plain text");
      await writeFile(`${project}/a.mdx`, "# mdx text");
      await writeFile(`${project}/empty.md`, "");
      await writeFile(`${project}/big.md`, bigFile);
      await writeFile(`${project}/docs/guide.md`, "# Guide\n\n[up](../src/app.ts:12)");
      await writeFile(
        `${project}/src/app.ts`,
        Array.from({ length: 40 }, (_, at) => `line ${at + 1}`).join("\n"),
      );
      await writeFile(`${home.dir}/notes.md`, "# Home notes\n\n[up](demo/src/app.ts:12)");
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

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

const restartWith = (
  window: Window,
  home: Effect.Success<ReturnType<typeof picoHomeWith>>,
  daemon: { readonly stop: Effect.Effect<void> },
  name: string,
  on: boolean,
) =>
  Effect.gen(function* () {
    yield* daemon.stop;
    yield* settled(statusOf(window), (status) => status === "Disconnected", "30 seconds");
    const file = `${home.home}/user/pico.toml`;
    yield* writeText(
      file,
      `${(yield* readFile(file)).replace(enabled(name, !on), "")}${enabled(name, on)}`,
    );
    const again = yield* startDaemon(home);
    yield* settled(statusOf(window), (status) => status === "Connected", "30 seconds");
    return again;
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

const replyShowing = ({ page }: Window) =>
  page
    .getByTestId("conversation-ui/row")
    .and(page.locator(`[data-type="${assistant}"]`))
    .filter({ hasText: "Files:" });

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

const setup = (toml = "") =>
  Effect.gen(function* () {
    const demo = yield* demoHome(toml);
    const window = yield* launch(demo.home.home);
    yield* openReply(window, demo.send);
    const link = (name: string) => replyShowing(window).getByRole("link", { name, exact: true });
    yield* promise(() => link("readme").waitFor({ timeout: 10_000 }));
    const switcher = window.page.getByRole("radiogroup", { name: "Shown by" });
    const body = (name: string) =>
      window.page.locator(`[role=region][tabindex="0"][aria-label="${name}"]:visible`);
    const radios = promise(() => switcher.getByRole("radio").allInnerTexts());
    const open = (name: string, title: string) =>
      Effect.gen(function* () {
        yield* promise(() => window.page.getByRole("tab", { name: "first", exact: true }).click());
        yield* promise(() => link(name).click());
        yield* settled(panels(window), (shown) => shown[0]?.includes(`${title} *`) === true);
      });
    return { ...demo, window, link, switcher, body, radios, open };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("pico/markdown-preview in the desktop window", (it) => {
  it.effect(
    "open a markdown file rendered with a switcher to its source and back, give other names no preview, and follow the file on disk keeping the scroll place",
    () =>
      Effect.gen(function* () {
        const { project, window, switcher, body, radios, open } = yield* setup();
        const readme = body("README.md");
        yield* open("readme", "README.md");
        yield* promise(() => readme.locator("h1").waitFor({ timeout: 10_000 }));
        expect(yield* radios).toStrictEqual(["pico/markdown-preview", "pico/files-ui"]);
        expect(
          yield* promise(() => switcher.getByRole("radio", { checked: true }).innerText()),
        ).toBe("pico/markdown-preview");
        expect(yield* promise(() => readme.locator("h1").innerText())).toBe("Readme title");
        expect(yield* promise(() => readme.locator("table td").allInnerTexts())).toStrictEqual([
          "a",
          "1",
        ]);
        expect(yield* promise(() => readme.locator("input[type=checkbox]").count())).toBe(2);
        yield* settled(
          promise(() => readme.locator("pre code span").filter({ visible: true }).count()),
          (count) => count > 0,
        );
        expect(yield* promise(() => readme.locator("[aria-label=Diagram] svg").count())).toBe(1);
        expect(yield* promise(() => readme.locator("[aria-label=Tree]").innerText())).toBe(
          "src\na.ts",
        );
        expect(yield* promise(() => readme.innerText())).not.toContain("# Readme");

        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui" }).click());
        yield* settled(
          promise(() => body("README.md").innerText()),
          (text) => text.includes("# Readme title"),
        );
        expect(yield* promise(() => body("README.md").locator("h1").count())).toBe(0);
        yield* promise(() =>
          switcher.getByRole("radio", { name: "pico/markdown-preview" }).click(),
        );
        yield* promise(() => body("README.md").locator("h1").waitFor());

        const scroll = () => body("README.md").evaluate((each) => each.scrollTop);
        yield* promise(() =>
          body("README.md").evaluate((each) => {
            each.scrollTop = 600;
          }),
        );
        const before = yield* promise(scroll);
        expect(before).toBeGreaterThan(300);
        yield* Effect.promise(() => appendFile(`${project}/README.md`, "\n\nAppended on disk."));
        yield* promise(() =>
          body("README.md").getByText("Appended on disk.").waitFor({ timeout: 10_000 }),
        );
        expect(Math.abs((yield* promise(scroll)) - before)).toBeLessThan(5);

        for (const [name, title] of [
          ["notes", "NOTES.MD"],
          ["mark", "a.markdown"],
        ] as const) {
          yield* open(name, title);
          yield* promise(() => body(title).locator("h1").waitFor({ timeout: 10_000 }));
          expect(yield* radios).toStrictEqual(["pico/markdown-preview", "pico/files-ui"]);
        }
        for (const [name, title] of [
          ["txt", "a.txt"],
          ["mdx", "a.mdx"],
        ] as const) {
          yield* open(name, title);
          yield* promise(() => body(title).waitFor({ timeout: 10_000 }));
          expect(yield* promise(() => body(title).locator("h1").count())).toBe(0);
          expect(yield* promise(() => switcher.count())).toBe(0);
        }
        yield* open("docs", "docs.md");
        expect(yield* promise(() => switcher.count())).toBe(0);
        yield* promise(() =>
          window.page
            .getByRole("list", { name: "Entries" })
            .getByRole("button", { name: /^inner\.txt/u })
            .waitFor({ timeout: 10_000 }),
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open a relative link of a markdown file from the file's own folder, in the place of the open page with a click and beside it with Mod, also in a file of the home",
    () =>
      Effect.gen(function* () {
        const { window, link, body, open } = yield* setup();
        const lineMark = window.page.locator("[data-lines]:visible");
        yield* open("guide", "guide.md");
        const up = () => body("guide.md").getByRole("link", { name: "up", exact: true });
        yield* promise(() => up().waitFor({ timeout: 10_000 }));
        yield* promise(() => up().click());
        yield* settled(panels(window), (shown) => shown[0]?.includes("app.ts *") === true);
        yield* promise(() => lineMark.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => lineMark.getAttribute("data-lines"))).toBe("12-12");
        expect(yield* panels(window)).toStrictEqual([["Sessions", "app.ts *"], ["first *"]]);

        yield* open("guide", "guide.md");
        yield* promise(() => up().click({ modifiers: ["ControlOrMeta"] }));
        yield* settled(panels(window), (shown) => shown[1]?.includes("app.ts *") === true);
        expect(yield* panels(window)).toStrictEqual([
          ["Sessions", "guide.md *"],
          ["first", "app.ts *"],
        ]);

        yield* promise(() => window.page.getByRole("tab", { name: "first", exact: true }).click());
        yield* promise(() => link("home").click());
        yield* promise(() => body("notes.md").getByRole("link", { name: "up" }).click());
        yield* promise(() => lineMark.waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => lineMark.getAttribute("data-lines"))).toBe("12-12");
        expect(yield* promise(() => window.page.getByRole("tab", { name: "app.ts" }).count())).toBe(
          1,
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "show an empty file as an empty page, and the first mebibyte of a larger one with the note of pico/files-ui",
    () =>
      Effect.gen(function* () {
        const { window, body, open, radios } = yield* setup();
        yield* open("empty", "empty.md");
        yield* settled(radios, (names) => names.length === 2);
        expect(yield* promise(() => body("empty.md").innerText())).toBe("");
        expect(
          (yield* promise(() =>
            window.page.locator("[role=alert]:visible").allInnerTexts(),
          )).filter((text) => text !== ""),
        ).toStrictEqual([]);
        yield* open("big", "big.md");
        yield* settled(
          promise(() => body("big.md").locator("h1").filter({ visible: true }).count()),
          (count) => count > 0,
          "30 seconds",
        );
        yield* promise(() =>
          window.page.getByText(/^Showing the first 1(\.0)? MiB of /u).waitFor({ timeout: 10_000 }),
        );
        yield* promise(() =>
          body("big.md").getByText(lastShown, { exact: true }).waitFor({ timeout: 30_000 }),
        );
        expect(yield* promise(() => body("big.md").getByText(firstCut).count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open a markdown file as source with no switcher once pico/markdown-preview is off, and once pico/markdown-ui is off, which turns the preview off with it",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window, body, open, radios, switcher } = yield* setup();
        const off = yield* restartWith(window, home, daemon, "@usepico/markdown-preview", false);
        yield* open("readme", "README.md");
        yield* settled(
          promise(() => body("README.md").innerText()),
          (text) => text.includes("# Readme title"),
          "30 seconds",
        );
        expect(yield* promise(() => switcher.count())).toBe(0);
        const again = yield* restartWith(window, home, off, "@usepico/markdown-preview", true);
        yield* open("readme", "README.md");
        yield* settled(radios, (names) => names.length === 2, "30 seconds");
        const markdownOff = yield* restartWith(window, home, again, "@usepico/markdown-ui", false);
        yield* settled(
          promise(() => body("README.md").innerText()),
          (text) => text.includes("# Readme title"),
          "30 seconds",
        );
        expect(yield* promise(() => switcher.count())).toBe(0);
        expect(markdownOff.report).toMatch(
          /^@usepico\/markdown-preview +pico\/markdown-preview +off/mu,
        );
      }).pipe(Effect.scoped),
    300_000,
  );
});
