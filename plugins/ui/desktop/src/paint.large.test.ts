import { expect, layer } from "@effect/vitest";
import { inflateSync } from "node:zlib";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { boxOf, launch, newSpace, panel, panels, promise, settled } from "../test/layout-window.ts";
import { Fixtures, startPico } from "../test/plugins.ts";

// A one-pixel PNG has one scanline, whose first pixel no filter changes, so the pixel is the three bytes after the filter byte.
const pixelOf = (png: Buffer) => {
  const parts: Array<Buffer> = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") {
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    }
  }
  return [...inflateSync(Buffer.concat(parts)).subarray(1, 4)];
};

// A hidden window paints no frames under Xvfb, so a screenshot never completes there; macOS paints it hidden.
const shownOnLinux = ({ app }: Window) =>
  process.platform === "linux"
    ? promise(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().forEach((each) => each.showInactive()),
        ),
      )
    : Effect.void;

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the pixels of the desktop window", (it) => {
  it.effect(
    "rings the close button of a Space, focused by keyboard, with 3:1 against the button's own background in each appearance",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* shownOnLinux(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* newSpace(window);
        yield* promise(() => page.getByRole("button", { name: "Space 1", exact: true }).focus());
        yield* promise(() => page.keyboard.press("Tab"));
        const close = page.getByRole("button", { name: "Close Space 1" });
        const box = yield* boxOf(close);
        const y = Math.round(box.y + box.height / 2);
        const pixel = (x: number) =>
          promise(async () =>
            pixelOf(await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: "css" })),
          );
        const luminance = (rgb: ReadonlyArray<number>) => {
          const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
            const c = channel / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        for (const scheme of ["dark", "light"] as const) {
          yield* promise(() => page.emulateMedia({ colorScheme: scheme }));
          yield* promise(() => page.waitForTimeout(400));
          const [ring, behind] = [
            luminance(yield* pixel(Math.floor(box.x) + 1)),
            luminance(yield* pixel(Math.floor(box.x) + 3)),
          ];
          const ratio = (Math.max(ring, behind) + 0.05) / (Math.min(ring, behind) + 0.05);
          expect(ratio).toBeGreaterThanOrEqual(3);
        }
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "draws the edge of a Panel at the four sides as the prototype does in each appearance: a ring inside in dark, a ring and shadow outside in light",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* shownOnLinux(window);
        yield* promise(() => page.setViewportSize({ width: 1000, height: 700 }));
        yield* settled(panels(window), (shown) => shown.length === 1);
        const box = yield* boxOf(panel(window, 0));
        const [left, top] = [Math.round(box.x), Math.round(box.y)];
        const [right, bottom] = [left + Math.round(box.width), top + Math.round(box.height)];
        const centre = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)] as const;
        const sides = {
          top: [centre[0], top],
          left: [left, centre[1]],
          right: [right - 1, centre[1]],
          bottom: [centre[0], bottom - 1],
          above: [centre[0], top - 1],
          before: [left - 1, centre[1]],
          after: [right, centre[1]],
          below: [centre[0], bottom],
        } as const;
        const read = () =>
          promise(
            async () =>
              Object.fromEntries(
                await Promise.all(
                  Object.entries(sides).map(async ([name, [x, y]]) => [
                    name,
                    pixelOf(
                      await page.screenshot({
                        clip: { x, y, width: 1, height: 1 },
                        scale: "css",
                      }),
                    ),
                  ]),
                ),
              ) as Record<keyof typeof sides, ReadonlyArray<number>>,
          );
        const near = (found: ReadonlyArray<number> | undefined, expected: ReadonlyArray<number>) =>
          expect(found?.map((channel, i) => Math.abs(channel - (expected[i] ?? 0)))).toSatisfy(
            (gaps: ReadonlyArray<number>) => gaps.every((gap) => gap <= 3),
          );
        yield* promise(() => page.emulateMedia({ colorScheme: "dark" }));
        yield* promise(() => page.waitForTimeout(400));
        const dark = yield* read();
        for (const side of ["top", "left", "right", "bottom"] as const) {
          near(dark[side], [31, 31, 33]);
        }
        yield* promise(() => page.emulateMedia({ colorScheme: "light" }));
        yield* promise(() => page.waitForTimeout(400));
        const light = yield* read();
        near(light["above"], [218, 218, 223]);
        near(light["before"], [216, 216, 221]);
        near(light["after"], [216, 216, 221]);
        near(light["below"], [210, 210, 216]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
