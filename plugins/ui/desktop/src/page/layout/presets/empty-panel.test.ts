// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import {
  aPreset,
  deviceStore,
  hello,
  offering,
  pick,
  settled,
  showWith,
  shownIn,
  todoList,
} from "../../../../test/spaces.ts";
import {
  click,
  idle,
  listing,
  named,
  resizing,
  sideBeside,
  sidebarName,
  updating,
  withChat,
} from "../../../../test/presets-dom.ts";

describe("the buttons of an empty Panel", () => {
  it.effect(
    "start what the plugins' openers make in that Panel, with an icon drawn in the color of the button",
    () =>
      Effect.gen(function* () {
        const opener = {
          label: "New list",
          open: () => Effect.succeed({ feature: todoList, props: {} }),
        };
        const { container } = yield* showWith((plugins) =>
          Stream.make(offering([], [], plugins, Stream.make([opener]))),
        );
        const buttons = () => [
          ...container.querySelectorAll<HTMLElement>(
            ".pico-space-dock:not([hidden]) .pico-empty-action",
          ),
        ];
        yield* settled(() => buttons().some((button) => button.textContent === "New list"));
        expect(buttons().map((button) => button.textContent)).toStrictEqual(["New list", "Open…"]);
        expect(
          buttons().map((button) => button.querySelector("svg")?.getAttribute("aria-hidden")),
        ).toStrictEqual(["true", "true"]);
        expect(
          buttons().map((button) => button.querySelector("use")?.getAttribute("href")),
        ).toStrictEqual(["#pico-icon-square-pen", "#pico-icon-plus"]);
        buttons()[0]?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[todoList]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "hide the sidebar of a Space for a layout with none, and keep its sidebar for one with a sidebar",
    () =>
      Effect.gen(function* () {
        const { container, run } = yield* showWith(listing([withChat, sideBeside]));
        yield* settled(
          () =>
            container.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]')?.hidden === false,
        );
        run("pico/ui/toggle-sidebar");
        pick(container, hello);
        yield* settled(() => sidebarName(container) === hello);
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Beside") !== undefined);
        expect(sidebarName(container)).toBe(hello);
        named(container, "Beside")?.click();
        yield* settled(() => shownIn(container).panels.length === 2);
        expect(sidebarName(container)).toBeNull();
        expect(
          container.querySelector('[aria-label="Toggle sidebar"]')?.getAttribute("aria-pressed"),
        ).toBe("false");

        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Chat") !== undefined);
        named(container, "Chat")?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(sidebarName(container)).toBe(todoList);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "start what the opener of the plugin as it is now makes, after a plugin update that kept the label",
    () =>
      Effect.gen(function* () {
        const opener = (feature: string) => ({
          label: "New",
          open: () => Effect.succeed({ feature, props: {} }),
        });
        const { update, lists } = yield* updating((plugins) =>
          offering([], [], plugins, Stream.make([opener(todoList)])),
        );
        const { container } = yield* showWith(
          lists((plugins) => offering([], [], plugins, Stream.make([opener(hello)]))),
        );
        const start = () =>
          container.querySelector<HTMLElement>(
            '.pico-space-dock:not([hidden]) [data-key="open New"]',
          );
        yield* settled(() => start() !== null);
        yield* update;
        yield* idle;
        start()?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[hello]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "start what the latest opener list of a plugin makes, when it emits the same label again with another tab",
    () =>
      Effect.gen(function* () {
        const opener = (feature: string) => ({
          label: "New",
          open: () => Effect.succeed({ feature, props: {} }),
        });
        const { container } = yield* showWith((plugins) =>
          Stream.make(offering([], [], plugins, Stream.make([opener(todoList)], [opener(hello)]))),
        );
        const start = () =>
          container.querySelector<HTMLElement>(
            '.pico-space-dock:not([hidden]) [data-key="open New"]',
          );
        yield* settled(() => start() !== null);
        yield* idle;
        start()?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[hello]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "draw and choose the layout of a preset as it is now, after a plugin update that kept its id, label and note",
    () =>
      Effect.gen(function* () {
        const { update, lists } = yield* updating((plugins) =>
          offering(
            [
              aPreset("one", {
                tabs: Effect.succeed({ main: [{ feature: hello, props: {} }] }),
              }),
            ],
            [],
            plugins,
          ),
        );
        const { container } = yield* showWith(
          lists((plugins) =>
            offering(
              [
                aPreset("one", {
                  ...sideBeside,
                  id: "acme/todo/one",
                  label: "one",
                }),
              ],
              [],
              plugins,
            ),
          ),
        );
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "one") !== undefined);
        const panels = () => named(container, "one")?.querySelectorAll("[data-panel]").length;
        expect(panels()).toBe(1);
        yield* update;
        yield* settled(() => panels() === 2);
        expect(panels()).toBe(2);
        named(container, "one")?.click();
        yield* settled(() => shownIn(container).panels.length === 2);
        expect(shownIn(container).panels).toStrictEqual([[], [todoList]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "choose the preset as it is now, after a plugin update that changed only the tabs it lays out",
    () =>
      Effect.gen(function* () {
        const one = (feature: string) =>
          aPreset("one", { tabs: Effect.succeed({ main: [{ feature, props: {} }] }) });
        const { update, lists } = yield* updating((plugins) => offering([one(hello)], [], plugins));
        const { container } = yield* showWith(
          lists((plugins) => offering([one(todoList)], [], plugins)),
        );
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "one") !== undefined);
        yield* update;
        yield* idle;
        named(container, "one")?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[todoList]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("takes the outline of a hovered layout away when the Space changes size", () =>
    Effect.gen(function* () {
      const observers = yield* resizing;
      const { container } = yield* showWith(listing([sideBeside]));
      click(container, '[aria-label="New Space"]');
      yield* settled(() => named(container, "Beside") !== undefined);
      named(container, "Beside")?.dispatchEvent(new Event("pointerenter"));
      expect(container.querySelectorAll(".pico-outline")).toHaveLength(1);
      const docks = container.querySelector<HTMLElement>(".pico-docks");
      Object.defineProperty(docks, "clientWidth", {
        value: 2400,
        configurable: true,
      });
      for (const callback of observers) callback();
      expect(container.querySelectorAll(".pico-outline")).toHaveLength(0);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
