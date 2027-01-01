// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { chmod, mkdir, realpath, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import {
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  showsPanels,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the file page's button to open a file in the system's default app", (it) => {
  it.effect(
    "asks the system for the shown file, shows a file that could run in its folder instead, and says why when the system cannot open it",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = yield* Effect.promise(async () => {
          const dir = `${await realpath(home.dir)}/data/my docs`;
          await mkdir(dir, { recursive: true });
          await writeFile(`${dir}/report.docx`, Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0]));
          await writeFile(`${dir}/notes.md`, "# hi\n");
          await writeFile(
            `${dir}/chart.png`,
            Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQSFgARAwQCgAdjgSBQe+XXgAAAABJRU5ErkJggg==",
              "base64",
            ),
          );
          await writeFile(`${dir}/run.sh`, "echo hi\n");
          await chmod(`${dir}/run.sh`, 0o755);
          return dir;
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            { label: "Word", path: `${data}/report.docx` },
            { label: "Notes", path: `${data}/notes.md` },
            { label: "Chart", path: `${data}/chart.png` },
            { label: "Run", path: `${data}/run.sh` },
          ]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const press = (name: string) =>
          promise(() => page.getByRole("button", { name, exact: true }).click());
        const open = page.getByRole("button", { name: "Open in default app", exact: true });
        const inBar = page.getByTestId("files-ui/open-in-bar").filter({ visible: true });
        const inMiddle = page.getByTestId("files-ui/open-in-middle").filter({ visible: true });

        yield* press("Word");
        yield* showsPanels(window, [["me/files-demo/demo", "report.docx *"]]);
        yield* promise(() => page.getByText("No plugin shows this file").waitFor());
        expect(yield* promise(() => open.count())).toBe(2);
        expect(yield* promise(() => inBar.count())).toBe(1);
        const log = { opened: new Array<string>(), shown: new Array<string>() };
        const reads = Effect.gen(function* () {
          log.opened.push(...(yield* window.openedPaths));
          log.shown.push(...(yield* window.shownPaths));
          return log;
        });
        yield* promise(() => inMiddle.click());
        yield* settled(reads, ({ opened }) => opened.length === 1);
        expect(log).toStrictEqual({ opened: [`${data}/report.docx`], shown: [] });

        yield* window.answerOpen("Failed to open path");
        yield* promise(() => inBar.click());
        const alert = page.getByRole("alert").filter({ hasText: "Could not open report.docx" });
        yield* promise(() => alert.waitFor());
        expect(yield* promise(() => alert.textContent())).toBe(
          "Could not open report.docx: the system found no app for it, or could not start the app.",
        );
        yield* promise(() => inBar.click());
        yield* promise(() => alert.waitFor({ state: "detached" }));
        yield* settled(reads, ({ opened }) => opened.length === 3);

        yield* promise(() => demo.click());
        yield* press("Notes");
        yield* promise(() =>
          page.getByRole("heading", { name: "notes.md", exact: true }).waitFor(),
        );
        yield* promise(() => inBar.waitFor());
        expect(yield* promise(() => open.count())).toBe(1);
        yield* promise(() => open.click());
        yield* settled(reads, ({ opened }) => opened.length === 4);
        expect(log.opened.at(-1)).toBe(`${data}/notes.md`);

        yield* promise(() => demo.click());
        yield* press("Chart");
        yield* promise(() =>
          page.getByRole("heading", { name: "chart.png", exact: true }).waitFor(),
        );
        yield* promise(() => inBar.waitFor());
        yield* promise(() => page.getByRole("img", { name: "chart.png", exact: true }).waitFor());
        expect(yield* promise(() => open.count())).toBe(1);
        yield* promise(() => inBar.click());
        yield* settled(reads, ({ opened }) => opened.length === 5);
        expect(log.opened.at(-1)).toBe(`${data}/chart.png`);

        yield* promise(() => demo.click());
        yield* press("Run");
        yield* promise(() => inBar.click());
        const note = page.getByRole("status").filter({ hasText: "shown in its folder" });
        yield* promise(() => note.waitFor());
        expect(yield* promise(() => note.textContent())).toBe(
          "run.sh could run as a program, so it was shown in its folder instead.",
        );
        yield* settled(reads, ({ shown }) => shown.length === 1);
        expect(log).toMatchObject({ shown: [`${data}/run.sh`] });
        expect(log.opened).toHaveLength(5);
      }),
    240_000,
  );
});
