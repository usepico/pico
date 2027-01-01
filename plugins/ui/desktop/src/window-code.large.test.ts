import { expect, layer } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { launch, promise, settled, statusOf } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { panel, written } from "../test/user-plugins.ts";

const connected = (window: Window) => settled(statusOf(window), (status) => status === "Connected");

const inHome = <A>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

const pagesIn = (home: string) =>
  Effect.map(
    inHome((fs) => fs.readDirectory(`${home}/page`)),
    (names) => names.filter((name) => name !== "current.json"),
  );

const relaunches = ({ app }: Window) =>
  promise(() =>
    app.evaluate(
      () => (globalThis as unknown as { harness: { relaunched: number } }).harness.relaunched,
    ),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a window whose pico brings pages with window code", (it) => {
  it.effect(
    "stays open over three pages with the same window code and still asks for a folder once the first page is gone, and asks once to start again for a page with other window code",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* written(home.home, "clock", panel("clock", { text: "page 1" }));
        let daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* connected(window);
        const [first = ""] = yield* pagesIn(home.home);
        for (const n of [2, 3, 4]) {
          yield* promise(() =>
            window.page.evaluate(() => Object.assign(globalThis, { marked: true })),
          );
          yield* daemon.stop;
          yield* written(home.home, "clock", panel("clock", { text: `page ${n}` }));
          daemon = yield* startDaemon(home);
          yield* promise(() => window.page.waitForFunction(() => !("marked" in globalThis)));
          yield* connected(window);
        }
        expect(yield* pagesIn(home.home)).not.toContain(first);
        expect(yield* relaunches(window)).toBe(0);
        yield* promise(() =>
          window.app.evaluate(() =>
            (
              globalThis as unknown as { harness: { folders: Array<{ folder: string }> } }
            ).harness.folders.push({ folder: "/chosen/folder" }),
          ),
        );
        expect(
          yield* promise(() =>
            window.page.evaluate(() =>
              (
                globalThis as unknown as {
                  picoDesktop: { chooseFolder: () => Promise<unknown> };
                }
              ).picoDesktop.chooseFolder(),
            ),
          ),
        ).toStrictEqual({ _tag: "Chosen", path: "/chosen/folder" });

        yield* promise(() =>
          window.page.evaluate(() => Object.assign(globalThis, { marked: true })),
        );
        yield* daemon.stop;
        const start = `${home.release}/plugins/ui/desktop/src/main/start.ts`;
        const source = yield* inHome((fs) => fs.readFileString(start));
        yield* writeFile(start, source.replace('name: "main",', 'name: "main", title: "pico!",'));
        yield* writeFile(`${home.release}/release.json`, '{"version":"next"}\n');
        yield* startDaemon(home);
        yield* settled(relaunches(window), (count) => count === 1);
        yield* Effect.sleep("2 seconds");
        expect(yield* relaunches(window)).toBe(1);
        expect(
          yield* promise(() =>
            window.page.evaluate(() => "marked" in globalThis).catch(() => false),
          ),
        ).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );
});
