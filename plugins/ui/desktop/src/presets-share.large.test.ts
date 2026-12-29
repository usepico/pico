import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, shownOnLinux } from "../test/electron.ts";
import { launch, settled } from "../test/layout-window.ts";
import { boxes, dragSash, newSpaceFrom, viewport, widths } from "../test/presets.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import type { Window } from "../test/electron.ts";

const enabled = `[plugins."@acme/side-preset-ui"]\nenabled = true\n`;

// What a share of a row or column comes to, which a size may differ from by the gap between Panels.
const gap = 8;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const side = (width: number, share = 0.3) => clamp(share * (width - 3 * gap), 320, 480);

// Waits for the side Panel to be this wide, and then reads it again, so that a width that is only
// passing through does not count.
const sideIs = (window: Window, expected: number, width: number) =>
  Effect.gen(function* () {
    const reads = () => Effect.map(widths(window), (each) => each.at(-1) ?? 0);
    yield* settled(reads(), (right) => Math.abs(right - expected) <= gap);
    yield* Effect.sleep("300 millis");
    const [left = 0, right = 0] = yield* widths(window);
    expect({ width, right: Math.round(right) }).toStrictEqual({
      width,
      right: expect.closeTo(expected, -1),
    });
    expect(Math.abs(left + right - (width - 3 * gap))).toBeLessThanOrEqual(gap);
  });

const at = (window: Window, width: number, height = 700) =>
  Effect.gen(function* () {
    yield* viewport(window, width, height);
    yield* shownOnLinux(window);
  });

const topIs = (window: Window, expected: (total: number) => number, height: number) =>
  Effect.gen(function* () {
    const read = () =>
      Effect.map(boxes(window), (each) => {
        const [top, ...rest] = each.toSorted((a, b) => a.y - b.y);
        const below = rest.reduce((most, box) => Math.max(most, box.height), 0);
        return { top: top?.height ?? 0, total: (top?.height ?? 0) + below };
      });
    yield* settled(read(), ({ top, total }) => Math.abs(top - expected(total)) <= gap);
    yield* Effect.sleep("300 millis");
    const { top, total } = yield* read();
    expect({ height, top: Math.round(top) }).toStrictEqual({
      height,
      top: expect.closeTo(expected(total), -1),
    });
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpenHooked), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the share of a Panel from a preset", (it) => {
  for (const [label, tabs] of [
    ["Notes beside", "with a tab"],
    ["Beside, empty", "with no tab"],
  ] as const)
    it.effect(
      `is 30% of the row within 320 and 480 px at every width ${tabs}, whatever width it was made at, after resizes both ways and after a restart at another width`,
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith(enabled);
          yield* startDaemon(home);
          const userData = yield* tempDir;
          const first = yield* launch(home.home, userData);
          yield* at(first, 2400);
          yield* newSpaceFrom(first, label);
          yield* sideIs(first, side(2400), 2400);
          for (const width of [1600, 1024, 1600, 2400, 1024]) {
            yield* at(first, width);
            yield* sideIs(first, side(width), width);
          }
          yield* at(first, 1600);
          yield* sideIs(first, side(1600), 1600);
          yield* Effect.sleep("1 second");
          yield* quit(first);
          for (const [start, then] of [
            [2400, 1600],
            [1024, 1600],
          ] as const) {
            const again = yield* launch(home.home, userData);
            yield* at(again, start);
            yield* sideIs(again, side(start), start);
            yield* at(again, then);
            yield* sideIs(again, side(then), then);
            yield* Effect.sleep("1 second");
            yield* quit(again);
          }
        }).pipe(Effect.scoped),
      240_000,
    );

  for (const [label, tabs] of [
    ["Stacked", "with a tab"],
    ["Stacked, empty", "with no tab"],
  ] as const)
    it.effect(
      `is 30% of the column's height up to 240 px at every height ${tabs}, after resizes both ways and after a restart at another height`,
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith(enabled);
          yield* startDaemon(home);
          const userData = yield* tempDir;
          const first = yield* launch(home.home, userData);
          const top = (total: number) => Math.min(240, 0.3 * total);
          yield* at(first, 1600, 1400);
          yield* newSpaceFrom(first, label);
          yield* topIs(first, top, 1400);
          for (const height of [500, 1000, 500, 1400]) {
            yield* at(first, 1600, height);
            yield* topIs(first, top, height);
          }
          yield* at(first, 1600, 500);
          yield* Effect.sleep("1 second");
          yield* quit(first);
          const again = yield* launch(home.home, userData);
          yield* at(again, 1600, 1400);
          yield* topIs(again, top, 1400);
          yield* at(again, 1600, 500);
          yield* topIs(again, top, 500);
          yield* quit(again);
        }).pipe(Effect.scoped),
      240_000,
    );

  it.effect(
    "takes the ratio the user drags a sash to as its share, for later resizes and after a restart",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled);
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* at(first, 1400);
        yield* newSpaceFrom(first, "Beside, empty");
        yield* sideIs(first, side(1400), 1400);
        yield* dragSash(first, 53);
        const [, dragged = 0] = yield* widths(first);
        const share = dragged / (1400 - 3 * gap);
        expect(share).toBeLessThan(0.28);
        yield* at(first, 1500);
        yield* sideIs(first, side(1500, share), 1500);
        yield* Effect.sleep("1 second");
        yield* quit(first);
        const again = yield* launch(home.home, userData);
        yield* at(again, 1700);
        yield* sideIs(again, side(1700, share), 1700);
        yield* quit(again);
      }).pipe(Effect.scoped),
    240_000,
  );
});
