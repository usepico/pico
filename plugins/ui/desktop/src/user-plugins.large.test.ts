import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  click,
  effectOf,
  launch,
  openFromMenu,
  panel as panelIn,
  panels,
  pickSidebar,
  promise,
  settled,
  shownIn,
  sidebar,
  texts,
} from "../test/layout-window.ts";
import { FirstParty, paletteOff, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { ownEffect, panel, written } from "../test/user-plugins.ts";

const shows = (where: ReturnType<typeof panelIn>, text: string | RegExp) =>
  promise(() => where.getByText(text).waitFor({ timeout: 5_000 }));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a plugin of the user's with a page half", (it) => {
  it.effect(
    "shows its tab, which calls its daemon half, its sidebar and its theme's colors, and runs on the window's effect, however it imports it and also with one of its own installed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* written(home.home, "clock", {
          ...ownEffect,
          ...panel("clock", {
            contributes: `sidebars: [Panel],
  hooks: [Theme.on("filter", (tokens) => ({ ...tokens, card: { light: "#123456", dark: "#123456" } }))],`,
          }),
        });
        yield* written(
          home.home,
          "barrel",
          panel("barrel", {
            imports: 'import { Effect as All } from "effect";',
            contributes:
              'hooks: [],\n});\nReflect.get(globalThis, "got")["me/barrel"].succeed = All.succeed;\nvoid ({',
          }),
        );
        yield* written(
          home.home,
          "area",
          panel("area", {
            imports: 'import { Html as Area } from "effect/ui/html";',
            contributes:
              'hooks: [],\n});\nReflect.get(globalThis, "got")["me/area"] = { component: Area.component };\nvoid ({',
          }),
        );
        const { report } = yield* startDaemon(home);
        expect(report.split("\n").filter((line) => line.startsWith("@me/"))).toStrictEqual([
          expect.stringMatching(/^@me\/area +me\/area +on$/u),
          expect.stringMatching(/^@me\/barrel +me\/barrel +on$/u),
          expect.stringMatching(/^@me\/clock +me\/clock +on$/u),
        ]);
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/clock/panel");
        const tab = yield* shownIn(window, 0);
        yield* shows(tab, "clock works");
        yield* click(tab, "Ask");
        yield* shows(tab, "asked 1");
        yield* pickSidebar(window, "me/clock/panel");
        yield* click(sidebar(window), "Ask");
        yield* shows(sidebar(window), "asked 2");
        expect(
          yield* promise(() =>
            window.page.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue("--card"),
            ),
          ),
        ).toBe("rgb(18, 52, 86)");
        expect(yield* effectOf(window)).toStrictEqual({
          "me/area": { component: true },
          "me/barrel": { succeed: true },
          "me/clock": { succeed: true },
        });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "fails alone: one that cannot be bundled is off, and the + menu says so with file and line, as it does of one that throws as it loads; one that throws as it draws or at a click fails in its own tab; every other tab works",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        const plugins = {
          files: panel("files", { imports: 'import * as fs from "node:fs";\nvoid fs;' }),
          gone: panel("gone", { imports: '// @ts-ignore\nimport "./gone.ts";' }),
          loads: panel("loads", { imports: 'throw new Error("boom at load");' }),
          draws: panel("draws", { draws: 'if (told === "") throw new Error("boom as it draws");' }),
          clicks: panel("clicks", { clicked: 'throw new Error("boom at a click");' }),
          works: panel("works"),
        };
        for (const [name, files] of Object.entries(plugins)) yield* written(home.home, name, files);
        const { report } = yield* startDaemon(home);
        const off = {
          "@me/files":
            "src/ui.ts:1: imports node:fs, which is built into Node; a browser has no such module",
          "@me/gone": 'src/ui.ts:2:8: Could not resolve: "./gone.ts"',
        };
        for (const [name, reason] of Object.entries(off))
          expect(report.split("\n").find((line) => line.startsWith(`${name} `))).toContain(reason);
        yield* (yield* scriptOn(home.home))("pico/workspaces/create", {
          name: "demo",
          projects: [home.dir],
        });

        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Sessions");
        yield* shows(yield* shownIn(window, 0), "demo");
        yield* openFromMenu(window, 0, "me/draws/panel");
        yield* shows(
          yield* shownIn(window, 0),
          /^me\/draws\/panel failed: Error: boom as it draws/u,
        );
        yield* openFromMenu(window, 0, "me/clicks/panel");
        const clicks = yield* shownIn(window, 0);
        yield* click(clicks, "Ask");
        yield* openFromMenu(window, 0, "me/works/panel");
        const works = yield* shownIn(window, 0);
        yield* click(works, "Ask");
        yield* shows(works, "asked 1");

        yield* click(panelIn(window, 0), "Open a tab");
        const problems = yield* texts(window.page.locator(".pico-menu-problem"));
        expect(problems).toStrictEqual([
          ...Object.entries(off).map(([name, reason]) => `${name}: ${reason}`),
          "the ui module of me/loads failed to load: Error: boom at load",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "shows a view that gives two siblings the same key as its fallback, and the other tabs keep working",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const dup = panel("dup");
        const source = dup["src/ui.ts"] ?? "";
        const ui = source.replace(
          "h.p(told),",
          'h.p(told), h.p.key("same").children("one"), h.p.key("same").children("two"),',
        );
        expect(ui).not.toBe(source);
        yield* written(home.home, "dup", { ...dup, "src/ui.ts": ui });
        yield* written(home.home, "works", panel("works"));
        yield* startDaemon(home);

        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/dup/panel");
        yield* shows(yield* shownIn(window, 0), /two siblings share the key/u);
        yield* openFromMenu(window, 0, "me/works/panel");
        const works = yield* shownIn(window, 0);
        yield* click(works, "Ask");
        yield* shows(works, "asked 1");
      }).pipe(Effect.scoped),
    180_000,
  );
});
