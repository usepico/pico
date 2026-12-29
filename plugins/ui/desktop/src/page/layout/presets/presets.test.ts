// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { FirstOpen } from "@usepico/ui/client";
import { PresetFailed } from "@usepico/ui-page/front-end";
import {
  aPreset,
  deviceStore,
  entriesIn,
  hello,
  offering,
  pick,
  settled,
  show,
  showWith,
  shownIn,
  stored,
  todoList,
} from "../../../../test/spaces.ts";

import {
  idle,
  click,
  blankPage,
  presetButtons,
  named,
  sidebarName,
  savedLayout,
  withChat,
  sideBeside,
  listing,
} from "../../../../test/presets-dom.ts";

describe("the + of the Space strip", () => {
  it.effect(
    "makes a Space with no tab whose Panel shows the Space's name to edit, each preset with a picture and a label, and the buttons, and one name with the strip",
    () =>
      Effect.gen(function* () {
        const { container } = yield* showWith(listing([withChat, sideBeside]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => presetButtons(container).length === 2);
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Space 1", "Space 2 *"],
          panels: [[]],
        });
        const title = container.querySelector<HTMLInputElement>(
          ".pico-space-dock:not([hidden]) .pico-empty-title",
        );
        expect([title?.value, title?.maxLength, title?.getAttribute("aria-label")]).toStrictEqual([
          "Space 2",
          40,
          "Space name",
        ]);
        expect(presetButtons(container).map((button) => button.textContent)).toStrictEqual([
          "ChatSessions and a new chat",
          "Beside",
        ]);
        expect(
          presetButtons(container).map((button) => button.querySelectorAll("[data-panel]").length),
        ).toStrictEqual([1, 2]);
        const actions = [
          ...container.querySelectorAll(".pico-space-dock:not([hidden]) .pico-empty-action"),
        ];
        expect(actions.map((button) => button.textContent)).toStrictEqual(["Open…"]);

        const type = (value: string, key = "Enter") => {
          if (title === null || title === undefined) return;
          title.focus();
          title.value = value;
          title.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        };
        type("  harbor ");
        yield* settled(() => shownIn(container).spaces[1] === "harbor *");
        yield* stored((json) => json.includes('"title":"harbor"'));
        expect(yield* savedLayout).toContain('"title":"harbor"');
        type("");
        expect([title?.value, shownIn(container).spaces[1]]).toStrictEqual(["harbor", "harbor *"]);
        type("again", "Escape");
        expect([title?.value, shownIn(container).spaces[1]]).toStrictEqual(["harbor", "harbor *"]);

        click(container, ".pico-space-title");
        container
          .querySelector(".pico-space-title:nth-child(1)")
          ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        const field = container.querySelector<HTMLInputElement>(".pico-space-rename");
        expect(field?.maxLength).toBe(40);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "gives the Space it makes the sidebar the Space it was made from has, shown or hidden as there",
    () =>
      Effect.gen(function* () {
        const { container, run } = yield* show;
        yield* settled(
          () =>
            container.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]')?.hidden === false,
        );
        run("pico/ui/toggle-sidebar");
        pick(container, hello);
        yield* settled(() => sidebarName(container) === hello);
        click(container, '[aria-label="New Space"]');
        expect(sidebarName(container)).toBe(hello);
        run("pico/ui/toggle-sidebar");
        expect(sidebarName(container)).toBeNull();
        click(container, '[aria-label="New Space"]');
        expect(sidebarName(container)).toBeNull();
        click(container, ".pico-space-title");
        expect(sidebarName(container)).toBe(hello);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the layout chosen on a blank Space's page", () => {
  it.effect(
    "gives that Space its sidebar, Panels and tabs, makes no other Space, runs the preset once for a double click, and saves the Space as no longer blank",
    () =>
      Effect.gen(function* () {
        let runs = 0;
        const exits: Array<string> = [];
        const counting = aPreset("count", {
          label: "Count",
          sidebar: { feature: "acme/greet/hello", props: {} },
          tabs: Effect.suspend(() => {
            runs += 1;
            return Effect.as(
              Effect.andThen(
                Effect.yieldNow,
                Effect.addFinalizer((exit) =>
                  Effect.sync(() => void exits.push(Exit.isSuccess(exit) ? "success" : "stopped")),
                ),
              ),
              { main: [{ feature: "acme/todo/list", props: {} }] },
            );
          }),
        });
        const { container } = yield* showWith(listing([counting]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Count") !== undefined);
        const card = named(container, "Count");
        card?.click();
        card?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Space 1", "Space 2 *"],
          panels: [["acme/todo/list"]],
        });
        expect(sidebarName(container)).toBe(hello);
        expect(blankPage(container)).toBeNull();
        yield* stored((json) => json.includes("acme/todo/list") && !json.includes('"blank":true'));
        expect(runs).toBe(1);
        expect(exits).toStrictEqual(["success"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "splits the Panels as the tree says, keeps their limits with the Space, and drops a limit once its row has one Panel left",
    () =>
      Effect.gen(function* () {
        const { container } = yield* showWith(listing([sideBeside]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Beside") !== undefined);
        named(container, "Beside")?.click();
        yield* settled(() => shownIn(container).panels.length === 2);
        expect(shownIn(container).panels).toStrictEqual([[], ["acme/todo/list"]]);
        const limits = (json: string | undefined, space = 1) =>
          Object.values(
            (
              JSON.parse(json ?? "{}") as {
                spaces: Array<{ limits: Record<string, unknown> }>;
              }
            ).spaces[space]?.limits ?? {},
          );
        yield* stored((json) => limits(json).length === 1);
        expect(limits(yield* savedLayout)).toStrictEqual([
          { widthShare: 0.3, minimumWidth: 320, maximumWidth: 480 },
        ]);
        const [first] = [
          ...container.querySelectorAll<HTMLElement>(
            ".pico-space-dock:not([hidden]) .pico-panel-close",
          ),
        ];
        first?.click();
        yield* settled(() => shownIn(container).panels.length === 1);
        yield* stored((json) => limits(json).length === 0);
        expect(limits(yield* savedLayout)).toStrictEqual([]);

        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Beside") !== undefined);
        named(container, "Beside")?.click();
        yield* settled(() => shownIn(container).panels.length === 2);
        yield* stored((json) => limits(json, 2).length === 1);
        const closes = [
          ...container.querySelectorAll<HTMLElement>(
            ".pico-space-dock:not([hidden]) .pico-panel-close",
          ),
        ];
        closes.at(-1)?.click();
        yield* settled(() => shownIn(container).panels.length === 1);
        yield* stored((json) => limits(json, 2).length === 0);
        expect(limits(yield* savedLayout, 2)).toStrictEqual([]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "draws a picture of two Panels in the proportions of the tree and hovers or focuses it without running the preset, outlining the Panels over the Space",
    () =>
      Effect.gen(function* () {
        let runs = 0;
        const counting = {
          ...sideBeside,
          tabs: Effect.suspend(() => {
            runs += 1;
            return Effect.succeed({});
          }),
        };
        const { container } = yield* showWith(listing([counting]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Beside") !== undefined);
        const card = named(container, "Beside");
        const boxes = [...(card?.querySelectorAll<HTMLElement>("[data-panel]") ?? [])].map(
          (box) => [box.dataset["panel"], Math.round(Number.parseFloat(box.style.width) * 10) / 10],
        );
        // 1280 px wide with 8 px at each edge and between the Panels: the side Panel is 30% of 1256 px.
        expect(boxes).toStrictEqual([
          ["main", 68.7],
          ["side", 29.4],
        ]);
        card?.dispatchEvent(new Event("pointerenter"));
        expect(container.querySelectorAll(".pico-outline-panel").length).toBe(2);
        card?.dispatchEvent(new Event("pointerleave"));
        expect(container.querySelectorAll(".pico-outline-panel").length).toBe(0);
        card?.dispatchEvent(new Event("focus"));
        expect(container.querySelectorAll(".pico-outline-panel").length).toBe(2);
        card?.dispatchEvent(new Event("blur"));
        yield* idle;
        expect(runs).toBe(0);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "leaves the Space blank and tells the person when the preset's effect fails, and lays out a tab whose plugin is off as any such tab",
    () =>
      Effect.gen(function* () {
        const broken = aPreset("broken", {
          label: "Broken",
          tabs: Effect.fail(new PresetFailed({ label: "Broken" })),
        });
        const missing = aPreset("missing", {
          label: "Missing",
          tabs: Effect.succeed({
            main: [{ feature: "acme/gone/page", props: {} }],
          }),
        });
        const { container } = yield* showWith(listing([broken, missing]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Broken") !== undefined);
        named(container, "Broken")?.click();
        yield* settled(
          () => container.querySelector<HTMLElement>(".pico-notice")?.hidden === false,
        );
        expect(container.querySelector(".pico-notice-text")?.textContent).toBe(
          "Could not set up Broken",
        );
        expect(blankPage(container)).not.toBeNull();
        expect(shownIn(container).panels).toStrictEqual([[]]);

        named(container, "Missing")?.click();
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([["acme/gone/page"]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a blank Space", () => {
  it.effect("stays blank after a restart, and when it is reopened after it was closed", () =>
    Effect.gen(function* () {
      const first = yield* showWith(listing([withChat]));
      click(first.container, '[aria-label="New Space"]');
      yield* stored((json) => json.includes('"blank":true'));
      yield* first.close;

      const { container } = yield* showWith(listing([withChat]));
      yield* settled(() => presetButtons(container).length === 1);
      expect(shownIn(container).spaces).toStrictEqual(["Space 1", "Space 2 *"]);
      expect(blankPage(container)).not.toBeNull();

      click(container, '[aria-label="Close Space 2"]');
      yield* settled(() => shownIn(container).spaces.length === 1);
      click(container, ".pico-notice-button");
      yield* settled(() => shownIn(container).spaces.length === 2);
      expect(shownIn(container).spaces).toStrictEqual(["Space 1", "Space 2 *"]);
      expect(blankPage(container)).not.toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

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
});

describe("the chevron beside the +", () => {
  it.effect(
    "opens a menu of Blank and each preset on a click, and makes one new Space with the one chosen",
    () =>
      Effect.gen(function* () {
        const { container } = yield* showWith(listing([withChat, sideBeside]));
        const chevron = container.querySelector<HTMLElement>(
          '[aria-label="New Space from a layout"]',
        );
        expect(chevron?.getAttribute("aria-haspopup")).toBe("menu");
        chevron?.dispatchEvent(new Event("pointerenter"));
        expect(entriesIn(container)).toStrictEqual([]);
        chevron?.click();
        yield* settled(() => entriesIn(container).length === 3);
        expect(entriesIn(container)).toStrictEqual([
          "Blank",
          "ChatSessions and a new chat",
          "Beside",
        ]);
        pick(container, "Beside");
        yield* settled(() => shownIn(container).panels.length === 2);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1", "Space 2 *"]);

        chevron?.click();
        yield* settled(() => entriesIn(container).length === 3);
        pick(container, "Blank");
        yield* settled(() => shownIn(container).spaces.length === 3);
        expect(blankPage(container)).not.toBeNull();
        expect(shownIn(container).panels).toStrictEqual([[]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("an empty Panel that is not in a blank Space", () => {
  it.effect(
    "shows one line and the buttons, with no title or layouts, and never replaces the tabs of the Space",
    () =>
      Effect.gen(function* () {
        const { container, requests } = yield* showWith(listing([withChat]));
        yield* Queue.offer(requests, {
          feature: "acme/todo/list",
          props: {},
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        const empty = () => container.querySelector(".pico-space-dock:not([hidden]) .pico-empty");
        expect(empty()).toBeNull();
        container
          .querySelector<HTMLElement>('[aria-label="Close acme/todo/list"], .dv-default-tab-action')
          ?.click();
        yield* settled(() => empty() !== null);
        expect(empty()?.textContent).toBe("Nothing open in this PanelOpen…Reopen closed tab");
        expect(empty()?.querySelector(".pico-empty-title")).toBeNull();
        expect(presetButtons(container)).toStrictEqual([]);
        expect(blankPage(container)).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "points at the sidebar by its title while the Space has no tab at all and its sidebar is shown",
    () =>
      Effect.gen(function* () {
        const { container, run, requests } = yield* show;
        yield* settled(
          () =>
            container.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]')?.hidden === false,
        );
        run("pico/ui/toggle-sidebar");
        pick(container, hello);
        yield* settled(() => sidebarName(container) === hello);
        yield* Queue.offer(requests, {
          feature: todoList,
          props: {},
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        click(container, ".dv-groupview:not(.dv-edge-group) .dv-default-tab-action");
        yield* settled(
          () =>
            container
              .querySelector(".pico-empty-line")
              ?.textContent?.startsWith("Open something") === true,
        );
        expect(container.querySelector(".pico-empty-line")?.textContent).toBe(
          `Open something from ${hello} on the left`,
        );
        run("pico/ui/toggle-sidebar");
        expect(container.querySelector(".pico-empty-line")?.textContent).toBe(
          "Nothing open in this Panel",
        );
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "lists the preset the first-open hook names first, on the page and in the menu, and the rest in the order of the plugins",
    () =>
      Effect.gen(function* () {
        for (const [id, labels] of [
          ["acme/todo/chat", ["Chat", "Beside", "Bare"]],
          ["acme/todo/beside", ["Beside", "Bare", "Chat"]],
          [null, ["Beside", "Bare", "Chat"]],
        ] as const) {
          const bare = aPreset("bare", { label: "Bare" });
          const { container } = yield* showWith((plugins) =>
            Stream.make(
              offering(
                [{ ...sideBeside, id: "acme/todo/beside", label: "Beside" }, bare, withChat],
                [FirstOpen.on("extend", () => id)],
                plugins,
              ),
            ),
          );
          click(container, '[aria-label="New Space"]');
          yield* settled(() => presetButtons(container).length === 3);
          yield* idle;
          const order = (texts: ReadonlyArray<string | null>) =>
            texts.map((text) => labels.find((label) => text?.startsWith(label)));
          expect(order(presetButtons(container).map((button) => button.textContent))).toStrictEqual(
            labels,
          );
          container.querySelector<HTMLElement>('[aria-label="New Space from a layout"]')?.click();
          yield* settled(() => entriesIn(container).length === 4);
          expect(order(entriesIn(container).slice(1))).toStrictEqual(labels);
          yield* (yield* KeyValueStore.KeyValueStore).clear;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "draws the pictures again after the Space changes size, as the proportions the Panels have there, and keeps the typed name and its focus",
    () =>
      Effect.gen(function* () {
        const observers: Array<() => void> = [];
        vi.stubGlobal(
          "ResizeObserver",
          class {
            readonly callback: () => void;
            constructor(callback: () => void) {
              this.callback = callback;
            }
            observe(element: Element) {
              if (element.classList.contains("pico-docks")) observers.push(this.callback);
            }
            disconnect() {}
            unobserve() {}
          },
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
        const { container } = yield* showWith(listing([sideBeside]));
        click(container, '[aria-label="New Space"]');
        yield* settled(() => named(container, "Beside") !== undefined);
        const side = () =>
          Math.round(
            Number.parseFloat(
              named(container, "Beside")?.querySelector<HTMLElement>('[data-panel="side"]')?.style
                .width ?? "0",
            ),
          );
        expect(side()).toBe(29);
        const title = container.querySelector<HTMLInputElement>(
          ".pico-space-dock:not([hidden]) .pico-empty-title",
        );
        title?.focus();
        if (title !== null) title.value = "Typed";
        const docks = container.querySelector<HTMLElement>(".pico-docks");
        Object.defineProperty(docks, "clientWidth", {
          value: 2400,
          configurable: true,
        });
        for (const callback of observers) callback();
        expect(side()).toBe(20);
        Object.defineProperty(docks, "clientWidth", {
          value: 1024,
          configurable: true,
        });
        for (const callback of observers) callback();
        expect(side()).toBe(31);
        expect(container.querySelector(".pico-space-dock:not([hidden]) .pico-empty-title")).toBe(
          title,
        );
        expect(title?.value).toBe("Typed");
        expect(document.activeElement).toBe(title);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("listens for the end of a sash drag only while one is under way", () =>
    Effect.gen(function* () {
      const live = new Set<unknown>();
      const add = document.addEventListener.bind(document);
      const remove = document.removeEventListener.bind(document);
      const watching = (type: string) => type === "pointerup" || type === "pointercancel";
      document.addEventListener = ((type: string, listener: never, options?: never) => {
        if (watching(type)) live.add(listener);
        add(type, listener, options);
      }) as typeof document.addEventListener;
      document.removeEventListener = ((type: string, listener: never, options?: never) => {
        if (watching(type)) live.delete(listener);
        remove(type, listener, options);
      }) as typeof document.removeEventListener;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          Reflect.deleteProperty(document, "addEventListener");
          Reflect.deleteProperty(document, "removeEventListener");
        }),
      );
      const { container } = yield* showWith(listing([]));
      yield* idle;
      const idleListeners = live.size;
      const sash = document.createElement("div");
      sash.className = "dv-sash";
      container.querySelector(".pico-space-dock")?.append(sash);
      sash.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(live.size).toBeGreaterThan(idleListeners);
      document.dispatchEvent(new Event("pointerup"));
      expect(live.size).toBe(idleListeners);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

it.effect("keeps Mod+T opening the + menu of the Panel in use on the blank page", () =>
  Effect.gen(function* () {
    const { container, run } = yield* show;
    run("pico/ui/open-tab");
    yield* settled(() => entriesIn(container).length > 0);
    expect(entriesIn(container)).toStrictEqual([todoList, hello]);
  }).pipe(Effect.provide(deviceStore), Effect.scoped),
);
