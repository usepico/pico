import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltTestApp, quit, type Window } from "../test/electron.ts";
import type { Hooks } from "../test/layout-page.ts";
import { launch, panels, promise, settled, spaces } from "../test/layout-window.ts";
import { Fixtures } from "../test/plugins.ts";

const delayWrites = ({ page }: Window, millis: number | "forever") =>
  promise(() =>
    page.evaluate(
      (delay) => (globalThis as unknown as { hooks: Hooks }).hooks.delayWrites(delay),
      millis,
    ),
  );

const newSpace = ({ page }: Window) =>
  promise(() => page.getByRole("button", { name: "New Space", exact: true }).click());

layer(Layer.mergeAll(BuiltTestApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("closing the desktop window while its layout is being written", (it) => {
  it.effect(
    "keeps a layout change made just before a quit whose write takes half a second",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startServer(home, serverDir, [ui, todo]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(home, userData);
            yield* settled(panels(window), (shown) => shown.length === 1);
            yield* delayWrites(window, 500);
            yield* newSpace(window);
            yield* settled(spaces(window), (titles) => titles.length === 2);
            yield* quit(window);
          }),
        );
        const window = yield* launch(home, userData);
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2 *"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "closes on a quit, without waiting for good, when the last layout write never ends",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startServer(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* delayWrites(window, "forever");
        yield* newSpace(window);
        yield* settled(spaces(window), (titles) => titles.length === 2);
        yield* quit(window).pipe(Effect.timeout("15 seconds"));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "reloads, and stays open, when told to reload while a layout write is pending",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startServer(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() =>
          window.page.evaluate(() => Object.assign(globalThis, { beforeReload: true })),
        );
        yield* delayWrites(window, "forever");
        yield* newSpace(window);
        yield* settled(spaces(window), (titles) => titles.length === 2);
        yield* promise(async () => {
          const loaded = window.page.waitForEvent("load");
          await window.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().forEach((open) => open.webContents.reload()),
          );
          await loaded;
        });
        expect(yield* promise(() => window.page.evaluate(() => "beforeReload" in globalThis))).toBe(
          false,
        );
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(
          yield* promise(() =>
            window.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
          ),
        ).toBe(1);
      }).pipe(Effect.scoped),
    120_000,
  );
});
