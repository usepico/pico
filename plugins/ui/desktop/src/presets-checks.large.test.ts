import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, shownOnLinux } from "../test/electron.ts";
import { mod, press } from "../test/keys-home.ts";
import {
  launch,
  panels,
  promise,
  settled,
  showsPanels,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import {
  boxes,
  dragColumnSash,
  dragSash,
  emptyPanels,
  newBlankSpace,
  newSpaceFrom,
  sidebarShown,
  viewport,
  widths,
} from "../test/presets.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import type { Window } from "../test/electron.ts";

const enabled = `[plugins."@acme/side-preset-ui"]\nenabled = true\n`;

const chat = (window: Window) =>
  settled(panels(window), (shown) => shown.length === 1 && shown[0]?.[0] === "New session *");

const menuItems = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-menu")
      .getByRole("menuitem")
      .evaluateAll((items) =>
        items.map(
          (item) => item.querySelector(".pico-menu-label")?.textContent ?? item.textContent ?? "",
        ),
      ),
  );

const focused = ({ page }: Window) =>
  promise(() =>
    page.evaluate(
      () =>
        document.activeElement?.querySelector(".pico-menu-label")?.textContent ??
        document.activeElement?.textContent ??
        "",
    ),
  );

const blankPage = (window: Window) =>
  settled(emptyPanels(window), ([page]) => page?.includes("Start from a layout") ?? false);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpenHooked), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the layouts a Space can start from, driven the way a person does", (it) => {
  it.effect(
    "opens the chevron menu by Enter, moves through it by the arrow keys, closes it by Escape and chooses by Enter",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* chat(window);
        const chevron = window.page.getByRole("button", {
          name: "New Space from a layout",
        });
        yield* promise(() => chevron.focus());
        yield* press(window, "Enter");
        yield* settled(menuItems(window), (items) => items.length === 3);
        expect(yield* menuItems(window)).toStrictEqual(["Blank", "Chat", "Automations"]);
        yield* press(window, "Escape");
        yield* settled(menuItems(window), (items) => items.length === 0);
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *"]);
        yield* press(window, "Enter");
        yield* settled(menuItems(window), (items) => items.length === 3);
        yield* press(window, "ArrowDown");
        const first = yield* focused(window);
        yield* press(window, "ArrowDown");
        const second = yield* focused(window);
        yield* press(window, "ArrowDown");
        const third = yield* focused(window);
        expect([first, second, third]).toStrictEqual(["Chat", "Automations", "Blank"]);
        yield* press(window, "ArrowDown");
        yield* press(window, "Enter");
        yield* settled(sidebarShown(window), (shown) => shown[0] === "Sessions");
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2 *"]);
        yield* chat(window);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "closes a blank Space and brings it back blank",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* chat(window);
        yield* newBlankSpace(window);
        yield* blankPage(window);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Close Space 2" }).click({ force: true }),
        );
        yield* settled(spaces(window), (shown) => shown.length === 1);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Reopen", exact: true }).first().click(),
        );
        yield* settled(spaces(window), (shown) => shown.length === 2);
        yield* blankPage(window);
        expect(yield* panels(window)).toStrictEqual([[]]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "opens the + menu by Mod+T, shows the first tab by Mod+1 and moves a tab to another Space in a Space made from a plugin's preset, and lays out a tab whose plugin is off as one",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* chat(window);
        yield* newSpaceFrom(window, "Notes beside");
        yield* showsPanels(window, [[], ["Notes *"]]);
        yield* press(window, mod("t"));
        yield* promise(() =>
          window.page.getByRole("menuitem", { name: "Sessions", exact: true }).waitFor(),
        );
        yield* press(window, "Escape");
        yield* press(window, mod("1"));
        yield* promise(() => tabIn(window, 1, "Notes").click({ button: "right" }));
        yield* promise(() =>
          window.page.getByRole("menuitem", { name: "Space 1", exact: true }).click(),
        );
        yield* showsPanels(window, [["New session", "Notes *"]]);
        yield* promise(() =>
          window.page.locator(".pico-space-title", { hasText: "Space 2" }).click(),
        );
        yield* showsPanels(window, [[], []]);

        yield* newSpaceFrom(window, "Missing tab");
        yield* settled(panels(window), (shown) => shown[0]?.length === 1);
        expect(yield* panels(window)).toStrictEqual([["acme/gone-ui/page *"]]);
        expect(yield* emptyPanels(window)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "stops a sash at the limits of a row and of a column when it is dragged to either side",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(enabled);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* chat(window);
        yield* viewport(window, 1600, 1000);
        yield* shownOnLinux(window);
        yield* newSpaceFrom(window, "Beside, empty");
        yield* settled(widths(window), (each) => each.length === 2);
        const side = () => Effect.map(widths(window), (each) => each[1] ?? 0);
        yield* dragSash(window, -600);
        expect(yield* side()).toBeLessThanOrEqual(480 + 8);
        expect(yield* side()).toBeGreaterThan(400);
        yield* dragSash(window, 900);
        expect(yield* side()).toBeGreaterThanOrEqual(320 - 8);
        expect(yield* side()).toBeLessThan(400);

        yield* newSpaceFrom(window, "Stacked, empty");
        yield* settled(boxes(window), (each) => each.length === 3);
        const top = () =>
          Effect.map(boxes(window), (each) => each.toSorted((a, b) => a.y - b.y)[0]?.height ?? 0);
        yield* dragColumnSash(window, 500);
        expect(yield* top()).toBeLessThanOrEqual(240 + 8);
        yield* dragColumnSash(window, -600);
        expect(yield* top()).toBeGreaterThanOrEqual(100 - 8);
        expect(yield* top()).toBeLessThan(160);
      }).pipe(Effect.scoped),
    120_000,
  );
});
