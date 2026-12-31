import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import {
  BuiltApp,
  envWith,
  openApp,
  type PageFrames,
  quit,
  type Window,
} from "../test/electron.ts";
import { click, openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, paletteOff, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { backgroundIsOneOf, rgbOf } from "../test/theme-window.ts";
import { panel, written } from "../test/user-plugins.ts";

type Home = Effect.Success<ReturnType<typeof picoHomeWith>>;

const solarized = {
  light: "#fdf6e3",
  dark: "#002b36",
  canvasLight: "#eee8d5",
  canvasDark: "#073642",
};
const catppuccin = { light: "#eff1f5", dark: "#1e1e2e" };

// The colors of pico/ui's defaults a Panel and the canvas under it are drawn in, in each appearance.
const defaultColors = ["#ffffff", "#131316", "#e9e9ed", "#09090b"];

const saveTheme = (home: Home, name: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home.home);
    yield* script("pico/settings/save", { set: { "pico/theme-ui/theme": name }, reset: [] });
  });

const open = (home: Home, userData: string, frames = false) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home.home],
      env: { ...envWith(yield* tempDir), ...(frames ? { PICO_TEST_FRAMES: "1" } : {}) },
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return window;
  });

const solarizedAfterSave = (window: Window) =>
  backgroundIsOneOf(window, [solarized.light, solarized.dark]);

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

// The screen may round a color a little, so a color counts as another within 3 in each channel, and a sample at
// the edge of a Panel blends it with its shadow, which 16 covers, and the default colors of pico/ui are further off.
const near = (a: string, b: string, within = 3) =>
  channels(a).every((value, at) => Math.abs(value - (channels(b)[at] ?? 0)) <= within);

const among = (color: string, colors: ReadonlyArray<string>, within = 3) =>
  colors.some((each) => near(color, each, within));

// A color as the page computes it is text: pico/ui's own light-dark(#ffffff, #131316) before the colors are
// registered, and rgb(255, 255, 255) after.
const isDefaultText = (computed: string) =>
  defaultColors.some(
    (hex) => computed.toLowerCase().includes(hex) || computed.includes(rgbOf(hex)),
  );

// The runs of animation frames in which the page computed a default color, each with where it is in the
// page's frames and what it computed.
const defaultRuns = (pageFrames: ReadonlyArray<PageFrames>) =>
  pageFrames
    .filter((run) => [run.background, run.sidebar, run.root, run.body].some(isDefaultText))
    .map(
      (run) =>
        `frame ${run.firstFrame} (${run.at} ms after the first, ${run.frames} frames): --background ${run.background}, --sidebar ${run.sidebar}, root ${run.root}, body ${run.body}`,
    );

const seen = (frames: ReadonlyArray<ReadonlyArray<string>>) => [...new Set(frames.flat())];

// The frames as runs of the same samples, for the failure message.
const runs = (frames: ReadonlyArray<ReadonlyArray<string>>) =>
  frames.reduce<Array<string>>((all, samples) => {
    const line = samples.join(" ");
    return all.at(-1)?.endsWith(` ${line}`) ? all : [...all, `${all.length}: ${line}`];
  }, []);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "12 minutes",
})("the theme a window starts on", (it) => {
  const remembered = (daemonRunning: boolean) =>
    Effect.gen(function* () {
      const home = yield* picoHomeWith(paletteOff);
      const daemon = yield* startDaemon(home);
      yield* saveTheme(home, "Solarized");
      const userData = yield* tempDir;
      const first = yield* open(home, userData);
      yield* solarizedAfterSave(first);
      yield* quit(first);
      if (!daemonRunning) yield* daemon.stop;
      const window = yield* open(home, userData, true);
      yield* solarizedAfterSave(window);
      yield* promise(() => window.page.waitForTimeout(3_000));
      const frames = yield* window.frames;
      // The page's own first paint comes after its module script ran, so the white of a page painted from
      // color-scheme alone never shows.
      const { firstPaint, scriptsRan } = yield* promise(() =>
        window.page.evaluate(() => ({
          firstPaint: performance.getEntriesByName("first-paint")[0]?.startTime ?? 0,
          scriptsRan: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming)
            .domContentLoadedEventStart,
        })),
      );
      expect(firstPaint).toBeGreaterThan(scriptsRan);
      return { frames, pageFrames: yield* window.pageFrames, home };
    }).pipe(Effect.scoped);

  for (const running of [true, false]) {
    it.effect(
      `paints no frame in the default colors when it opens on Solarized with pico ${running ? "running" : "stopped"}`,
      () =>
        Effect.gen(function* () {
          const { frames, pageFrames } = yield* remembered(running);
          // The page's own frames, from its first, are the first witness: the page computed Solarized in
          // some frame, and no frame before or after computed a default color.
          expect(
            pageFrames.some(
              (run) =>
                run.background === rgbOf(solarized.light) ||
                run.background === rgbOf(solarized.dark),
            ),
          ).toBe(true);
          expect(defaultRuns(pageFrames)).toStrictEqual([]);
          expect(frames.length).toBeGreaterThan(0);
          // The hidden window's surface is blank white until its first frame arrives, which the page's own
          // frames above show to be none of the page's. A frame of the default colors has a canvas or a dark
          // Panel in at least one sample.
          const started = frames.findIndex((samples) =>
            samples.some((color) => color !== "#ffffff"),
          );
          const painted = frames.slice(Math.max(started, 0));
          const wrong = painted.filter((samples) =>
            samples.some((color) => among(color, defaultColors)),
          );
          expect({ runs: runs(painted), wrong: wrong.length }).toStrictEqual({
            runs: runs(painted),
            wrong: 0,
          });
          const allowed = [
            solarized.light,
            solarized.dark,
            solarized.canvasLight,
            solarized.canvasDark,
          ];
          expect(seen(painted).filter((color) => !among(color, allowed, 16))).toStrictEqual([]);
        }),
      300_000,
    );
  }

  it.effect(
    "ends on the default colors once pico/theme-ui is off, opens on the defaults and then Solarized from broken text, and never shows Solarized to another home",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        const daemon = yield* startDaemon(home);
        yield* saveTheme(home, "Solarized");
        const userData = yield* tempDir;
        const first = yield* open(home, userData);
        yield* solarizedAfterSave(first);
        // Broken text under the home's key, as a store from another version or a failed write may leave.
        yield* promise(() =>
          first.page.evaluate(() => {
            for (const key of Object.keys(localStorage))
              if (key.startsWith("pico/ui/theme:")) localStorage.setItem(key, "{broken");
          }),
        );
        yield* quit(first);
        const broken = yield* open(home, userData, true);
        yield* solarizedAfterSave(broken);
        const framesOfBroken = yield* broken.frames;
        expect(seen(framesOfBroken).some((color) => among(color, defaultColors))).toBe(true);
        yield* quit(broken);

        // Another home with Default, in the same app data.
        const other = yield* picoHomeWith(paletteOff);
        yield* startDaemon(other);
        const second = yield* open(other, userData, true);
        yield* promise(() => second.page.waitForTimeout(3_000));
        const framesOfOther = seen(yield* second.frames);
        expect(
          framesOfOther.filter((color) =>
            among(color, [
              solarized.light,
              solarized.dark,
              solarized.canvasLight,
              solarized.canvasDark,
            ]),
          ),
        ).toStrictEqual([]);
        yield* quit(second);

        // pico/theme-ui turned off: the remembered colors do not stay.
        yield* daemon.stop;
        yield* promise(() =>
          Bun.write(
            `${home.home}/user/pico.toml`,
            `${paletteOff}[plugins."@usepico/theme-ui"]\nenabled = false\n`,
          ),
        );
        yield* startDaemon(home);
        const off = yield* open(home, userData);
        yield* backgroundIsOneOf(off, ["#ffffff", "#131316"]);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "ends on the theme saved while the window was closed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const first = yield* open(home, userData);
        yield* backgroundIsOneOf(first, ["#ffffff", "#131316"]);
        yield* quit(first);
        yield* saveTheme(home, "Catppuccin");
        const window = yield* open(home, userData);
        yield* backgroundIsOneOf(window, [catppuccin.light, catppuccin.dark]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens in the default colors with pico/settings off, and its other plugins work",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(
          `${paletteOff}[plugins."@usepico/settings"]\nenabled = false\n`,
        );
        yield* written(home.home, "mine", panel("mine"));
        yield* startDaemon(home);
        const window = yield* open(home, yield* tempDir);
        yield* backgroundIsOneOf(window, ["#ffffff", "#131316"]);
        yield* openFromMenu(window, 0, "me/mine/panel");
        const tab = window.page.locator('section[aria-label="mine"]');
        yield* click(tab, "Ask");
        yield* promise(() => tab.getByText("asked 1").waitFor({ timeout: 5_000 }));
      }).pipe(Effect.scoped),
    300_000,
  );
});
