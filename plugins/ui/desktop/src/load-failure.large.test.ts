import { expect, layer } from "@effect/vitest";
import type { Page } from "playwright";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { fieldOf } from "../test/settings-fields.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { panel, written } from "../test/user-plugins.ts";

const whyOf = (page: Page, name: string) =>
  promise(() =>
    page
      .getByTestId("settings-ui/plugin")
      .filter({ has: fieldOf(page, `plugin:@me/${name}`) })
      .locator('[id$=":why"]')
      .allInnerTexts(),
  );

const swapped = (name: string, from: string, to: string) => {
  const files = panel(name);
  const source = files["src/ui.ts"] ?? "";
  expect(source).toContain(from);
  return { ...files, "src/ui.ts": source.replace(from, to) };
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the Plugins tab of a plugin whose UI did not load in the window", (it) => {
  it.effect(
    "says why on the row of each, keeps its switch on, says nothing of one that works or is off in pico, drops the line while the plugin is switched off, and drops it once the fixed UI loads",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const weather = panel("weather", { imports: 'throw new Error("no city is set");' });
        const fixed = panel("weather");
        const plugins = {
          clock: panel("clock"),
          notes: panel("notes", { imports: '// @ts-ignore\nimport "./gone.ts";' }),
          weather,
          plain: swapped(
            "plain",
            "export default UiPlugin.define(",
            "export default { made: false };\nconst unused = UiPlugin.define(",
          ),
          nokey: swapped(
            "nokey",
            "features: Panel.toLayer(View).pipe(Layer.provideMerge(ask)),",
            'features: Panel.toLayer(View).pipe(Layer.provideMerge(ask), Layer.merge(Layer.effectDiscard(Effect.die(new Error("no key"))))),',
          ),
        };
        for (const [name, files] of Object.entries(plugins)) yield* written(home.home, name, files);
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Plugins");
        yield* promise(() => page.locator('[data-field="plugin:@me/weather"]').waitFor());
        const weatherSwitch = page.locator('[data-field="plugin:@me/weather"]');
        const line = "Its UI did not load: Error: no city is set";
        yield* settled(whyOf(page, "weather"), (texts) => texts.length === 1);
        expect(yield* whyOf(page, "weather")).toStrictEqual([line]);
        expect(yield* promise(() => weatherSwitch.isChecked())).toBe(true);
        const look = (name: string) =>
          promise(() =>
            page.locator(`[data-field="plugin:@me/${name}"]`).evaluate((element) => {
              const row = element.parentElement as HTMLElement;
              const why = row.querySelector('[id$=":why"]');
              const ids = (element.getAttribute("aria-describedby") ?? "").split(" ");
              return {
                idle: element.className.includes("idle"),
                dark: row.className.includes("dark"),
                title: getComputedStyle(row.querySelector("h3") as Element).color,
                problem: why?.className.includes("problem") ?? false,
                described: document.getElementById(ids[0] ?? "")?.textContent ?? null,
              };
            }),
          );
        const [seen, working] = [yield* look("weather"), yield* look("clock")];
        expect(seen).toMatchObject({ idle: false, dark: false, problem: true, described: line });
        expect(seen.title).toBe(working.title);

        expect(yield* whyOf(page, "notes")).toStrictEqual([
          'Off: src/ui.ts:2:8: Could not resolve: "./gone.ts"',
        ]);
        expect(yield* whyOf(page, "clock")).toStrictEqual([]);
        const plain = yield* whyOf(page, "plain");
        expect(plain).toStrictEqual([
          "Its UI did not load: it has no default export made by UiPlugin.define",
        ]);
        expect(yield* whyOf(page, "nokey")).toStrictEqual(["Its UI did not load: Error: no key"]);

        yield* promise(() => weatherSwitch.click());
        yield* settled(whyOf(page, "weather"), (texts) => texts.length === 0);
        yield* promise(() => weatherSwitch.click());
        yield* settled(whyOf(page, "weather"), (texts) => texts.length === 1);
        expect(yield* whyOf(page, "weather")).toStrictEqual([line]);

        yield* daemon.stop;
        yield* written(home.home, "weather", fixed);
        yield* startDaemon(home);
        // The window opens the page of the new start, which replaces the document.
        yield* promise(() =>
          page.locator('[data-field="plugin:@me/weather"]').waitFor({ timeout: 60_000 }),
        );
        yield* settled(
          whyOf(page, "weather").pipe(Effect.catchCause(() => Effect.succeed(["reloading"]))),
          (texts) => texts.length === 0,
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    240_000,
  );
});
