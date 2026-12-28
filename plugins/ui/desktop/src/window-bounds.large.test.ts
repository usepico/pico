import { readFile, writeFile } from "node:fs/promises";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { launch, promise } from "../test/layout-window.ts";

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const boundsOf = ({ app }: Window) =>
  promise(() =>
    app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      return window?.getBounds() ?? { x: 0, y: 0, width: 0, height: 0 };
    }),
  );

const workAreaOf = ({ app }: Window) =>
  promise(() => app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea));

const setBounds = ({ app }: Window, bounds: Bounds) =>
  promise(() =>
    app.evaluate(({ BrowserWindow }, wanted) => {
      BrowserWindow.getAllWindows().forEach((window) => window.setBounds(wanted));
    }, bounds),
  );

const stateFile = (userData: string) => `${userData}/Local State`;

const readState = async (userData: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(stateFile(userData), "utf8"));

// Rewrites fields of the saved window in the Local State the app wrote, and keeps the rest.
const editSaved = async (userData: string, change: Record<string, unknown>) => {
  const state = await readState(userData);
  const states = state["windowStates"] as Record<string, Record<string, unknown>>;
  await writeFile(
    stateFile(userData),
    JSON.stringify({ ...state, windowStates: { ...states, main: { ...states["main"], ...change } } }),
  );
};

const inside = (bounds: Bounds, area: Bounds) =>
  bounds.x >= area.x &&
  bounds.y >= area.y &&
  bounds.x + bounds.width <= area.x + area.width &&
  bounds.y + bounds.height <= area.y + area.height;

const within = (actual: Bounds, expected: Bounds) => {
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(actual[key] - expected[key])).toBeLessThanOrEqual(1);
};

const target: Bounds = { x: 80, y: 60, width: 1240, height: 700 };
const first: Bounds = { x: 0, y: 0, width: 1024, height: 680 };

const sizeOf = ({ width, height }: Bounds) => ({ width, height });

// Opens the app, moves its window to `bounds`, and quits.
const savedAt = (home: string, userData: string, bounds: Bounds) =>
  Effect.scoped(
    Effect.gen(function* () {
      const window = yield* launch(home, userData);
      yield* setBounds(window, bounds);
      yield* quit(window);
    }),
  );

const reopened = (home: string, userData: string) =>
  Effect.gen(function* () {
    const window = yield* launch(home, userData);
    return { bounds: yield* boundsOf(window), area: yield* workAreaOf(window) };
  }).pipe(Effect.scoped);

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "2 minutes" })(
  "the desktop window's size and position",
  (it) => {
    it.effect(
      "opens at 1024 x 680 on a first start",
      () =>
        Effect.gen(function* () {
          const { bounds } = yield* reopened(yield* tempDir, yield* tempDir);
          expect(sizeOf(bounds)).toStrictEqual(sizeOf(first));
        }),
      120_000,
    );

    it.effect(
      "opens where and as large as it was after a quit",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          yield* savedAt(home, userData, target);
          within((yield* reopened(home, userData)).bounds, target);
        }),
      120_000,
    );

    it.effect(
      "keeps the bounds when the window is closed by its close button",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          yield* Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home, userData);
              yield* setBounds(window, target);
              const closed = yield* promise(async () => {
                const exit = window.app.waitForEvent("close");
                await window.app.evaluate(({ BrowserWindow }) =>
                  BrowserWindow.getAllWindows().forEach((open) => open.close()),
                );
                return exit;
              });
              expect(closed).toBeUndefined();
            }),
          );
          within((yield* reopened(home, userData)).bounds, target);
        }),
      120_000,
    );

    it.effect(
      "opens fully inside a present display when the saved bounds lie on one that is gone, and cuts a saved size larger than the display",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          yield* savedAt(home, userData, target);
          const { area } = yield* reopened(home, userData);
          const gone = { left: area.x + area.width + 3500, top: 200 };
          yield* promise(() =>
            editSaved(userData, {
              ...gone,
              right: gone.left + target.width,
              bottom: gone.top + target.height,
            }),
          );
          const moved = (yield* reopened(home, userData)).bounds;
          expect(inside(moved, area)).toBe(true);
          expect(sizeOf(moved)).toStrictEqual(sizeOf(target));

          yield* promise(() =>
            editSaved(userData, {
              left: area.x,
              top: area.y,
              right: area.x + area.width + 2000,
              bottom: area.y + area.height + 2000,
            }),
          );
          const cut = (yield* reopened(home, userData)).bounds;
          expect(inside(cut, area)).toBe(true);
          expect(sizeOf(cut)).toStrictEqual(sizeOf(area));
        }),
      120_000,
    );

    it.effect(
      "opens at 1024 x 680, with no error, when the saved state is broken or holds impossible numbers",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          yield* savedAt(home, userData, target);
          within((yield* reopened(home, userData)).bounds, target);
          const damages: ReadonlyArray<Record<string, unknown>> = [
            { left: "80", top: "60", right: "1320", bottom: "760" },
            { left: 80, top: 60, right: 80, bottom: 60 },
            { left: 80, top: 60, right: 40, bottom: 20 },
            { left: -1e12, top: -1e12, right: 1e12, bottom: 1e12 },
            { left: 80.5, top: 60, right: 1320, bottom: 760 },
            { left: null, top: [], right: {}, bottom: true },
          ];
          for (const damage of damages) {
            yield* promise(() => editSaved(userData, damage));
            expect(sizeOf((yield* reopened(home, userData)).bounds)).toStrictEqual(sizeOf(first));
          }
          yield* promise(() => writeFile(stateFile(userData), "{ not json"));
          expect(sizeOf((yield* reopened(home, userData)).bounds)).toStrictEqual(sizeOf(first));
        }),
      120_000,
    );
  },
);
