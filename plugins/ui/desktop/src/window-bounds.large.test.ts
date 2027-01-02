import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { launch, promise, settled } from "../test/layout-window.ts";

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
  JSON.parse(await Bun.file(stateFile(userData)).text());

// Rewrites fields of the saved window in the Local State the app wrote, and keeps the rest.
const editSaved = async (userData: string, change: Record<string, unknown>) => {
  const state = await readState(userData);
  const states = state["windowStates"] as Record<string, Record<string, unknown>>;
  await Bun.write(
    stateFile(userData),
    JSON.stringify({
      ...state,
      windowStates: { ...states, main: { ...states["main"], ...change } },
    }),
  );
};

// The work area of a display can change by a point between the restore and the read, as the Dock does on the macOS runner.
const inside = (bounds: Bounds, area: Bounds, slack = 1) =>
  bounds.x >= area.x - slack &&
  bounds.y >= area.y - slack &&
  bounds.x + bounds.width <= area.x + area.width + slack &&
  bounds.y + bounds.height <= area.y + area.height + slack;

const keys = ["x", "y", "width", "height"] as const;

const near = (actual: Bounds, expected: Bounds) =>
  keys.every((key) => Math.abs(actual[key] - expected[key]) <= 1);

const within = (actual: Bounds, expected: Bounds) => expect(near(actual, expected)).toBe(true);

// On Linux, Electron loses a move or resize made within 200 ms before the close.
const saveDelayMs = 500;

const target: Bounds = { x: 80, y: 60, width: 900, height: 600 };
const firstStart: Bounds = { x: 0, y: 0, width: 1024, height: 680 };

const savedOn = (area: Bounds) => ({
  workAreaLeft: area.x,
  workAreaTop: area.y,
  workAreaRight: area.x + area.width,
  workAreaBottom: area.y + area.height,
});

const sizeOf = ({ width, height }: Bounds) => ({ width, height });

// Moves the window to `bounds`, waits until it has them and Electron has saved them, and returns
// the bounds the window has.
const movedTo = (window: Window, bounds: Bounds) =>
  Effect.gen(function* () {
    yield* setBounds(window, bounds);
    const has = yield* settled(boundsOf(window), (now) => near(now, bounds));
    yield* Effect.sleep(`${saveDelayMs} millis`);
    return has;
  });

// Opens the app, moves its window to `bounds`, quits, and returns the bounds the window had before.
const savedAt = (home: string, userData: string, bounds: Bounds) =>
  Effect.scoped(
    Effect.gen(function* () {
      const window = yield* launch(home, userData);
      const before = yield* movedTo(window, bounds);
      yield* quit(window);
      return before;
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
          expect(sizeOf(bounds)).toStrictEqual(sizeOf(firstStart));
        }),
      120_000,
    );

    it.effect(
      "opens where and as large as it was after a quit",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          const before = yield* savedAt(home, userData, target);
          within(before, target);
          within((yield* reopened(home, userData)).bounds, before);
        }),
      120_000,
    );

    it.effect(
      "keeps the bounds when the window is closed by its close button",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          let before = firstStart;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home, userData);
              before = yield* movedTo(window, target);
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
          within(before, target);
          within((yield* reopened(home, userData)).bounds, before);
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
          // What a display at x + 5000 would have saved: its own work area, and bounds on it.
          const goneArea = { ...area, x: area.x + 5000 };
          yield* promise(() =>
            editSaved(userData, {
              ...savedOn(goneArea),
              left: goneArea.x + 80,
              top: goneArea.y + 60,
              right: goneArea.x + 80 + target.width,
              bottom: goneArea.y + 60 + target.height,
            }),
          );
          const movedOpening = yield* reopened(home, userData);
          const moved = movedOpening.bounds;
          expect(inside(moved, movedOpening.area)).toBe(true);
          expect(sizeOf(moved)).toStrictEqual(sizeOf(target));

          // A display larger than this one saved a window as large as its own work area.
          const large = { ...area, width: area.width + 2000, height: area.height + 2000 };
          yield* promise(() =>
            editSaved(userData, {
              ...savedOn(large),
              left: large.x,
              top: large.y,
              right: large.x + large.width,
              bottom: large.y + large.height,
            }),
          );
          const cutOpening = yield* reopened(home, userData);
          const cut = cutOpening.bounds;
          expect(inside(cut, cutOpening.area)).toBe(true);
          within(cut, { ...cut, ...sizeOf(cutOpening.area) });
        }),
      120_000,
    );

    it.effect(
      "opens at 1024 x 680, with no error, when the saved state is broken or holds impossible numbers",
      () =>
        Effect.gen(function* () {
          const [home, userData] = [yield* tempDir, yield* tempDir];
          const before = yield* savedAt(home, userData, target);
          within((yield* reopened(home, userData)).bounds, before);
          const damages: ReadonlyArray<Record<string, unknown>> = [
            { left: "80", top: "60", right: "980", bottom: "660" },
            { left: 80, top: 60, right: 80, bottom: 60 },
            { left: 80, top: 60, right: 40, bottom: 20 },
            { left: -1e12, top: -1e12, right: 1e12, bottom: 1e12 },
            { left: 80.5, top: 60, right: 980, bottom: 660 },
            { left: null, top: [], right: {}, bottom: true },
          ];
          for (const damage of damages) {
            yield* promise(() => editSaved(userData, damage));
            expect(sizeOf((yield* reopened(home, userData)).bounds)).toStrictEqual(
              sizeOf(firstStart),
            );
          }
          yield* promise(() => Bun.write(stateFile(userData), "{ not json"));
          expect(sizeOf((yield* reopened(home, userData)).bounds)).toStrictEqual(
            sizeOf(firstStart),
          );
        }),
      120_000,
    );
  },
);
