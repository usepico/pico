// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Layout } from "@usepico/ui/client";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import {
  Greeting,
  Letter,
  deviceStore,
  entriesIn,
  hello,
  layoutKey,
  pick,
  settled,
  show,
  showWith,
  shownIn,
  stored,
  todoList,
} from "../../../test/spaces.ts";

// What the window's layout is asked when a component in no tab runs the Layout.open command.
const requestOf = (command: { readonly args: unknown }): OpenRequest => ({
  ...Schema.decodeUnknownSync(
    Schema.Struct({
      feature: Schema.String,
      props: Schema.Unknown,
      where: Schema.Literals(["tab", "beside", "replace", "reuse", "space", "reveal"]),
    }),
  )(command.args),
  caller: null,
});

// The current Space's sidebar as its name and text, null while none is in view.
const sidebarIn = (container: HTMLElement) => {
  const sidebar = container.querySelector<HTMLElement>(
    ".pico-space-dock:not([hidden]) .pico-sidebar:not([hidden])",
  );
  return sidebar === null
    ? null
    : [
        sidebar.querySelector(".pico-sidebar-name")?.textContent,
        sidebar.querySelector(".pico-tab")?.textContent,
      ];
};

const toggleIn = (container: HTMLElement) => {
  const button = container.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]');
  if (button === null) throw new Error("the window has no sidebar button");
  return button;
};

const nameIn = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(
    ".pico-space-dock:not([hidden]) .pico-sidebar:not([hidden]) button.pico-sidebar-name",
  );

const toggling = "pico/ui/toggle-sidebar";

const savedLayout = Effect.flatMap(KeyValueStore.KeyValueStore, (store) => store.get(layoutKey));

const emptyDock =
  '{"grid":{"root":{"type":"branch","data":[{"type":"leaf","data":{"views":[],"id":"1"},"size":100}],"size":100},"width":100,"height":100,"orientation":"HORIZONTAL"},"panels":{},"activeGroup":"1"}';

// Not JSON, a current Space that is not among the Spaces, and a Space dockview cannot lay out.
const unreadables = [
  "{",
  `{"current":"space-9","spaces":[{"id":"space-1","title":"Space 2","dock":${emptyDock},"recent":[]}]}`,
  '{"current":"space-1","spaces":[{"id":"space-1","title":"Space 2","dock":{"grid":{},"panels":{}},"recent":[]}]}',
];

describe("the window's layout", () => {
  it.effect("marks the strip of Spaces and a sidebar with test ids", () =>
    Effect.gen(function* () {
      const { container } = yield* show;
      yield* settled(() => !toggleIn(container).hidden);
      toggleIn(container).click();
      pick(container, hello);
      yield* settled(() => sidebarIn(container)?.[1] === "Hello anonymous");
      const count = (selector: string) => container.querySelectorAll(selector).length;
      expect([
        count('[data-testid="ui-desktop/space-strip"]'),
        count('[data-testid="ui-desktop/sidebar"]'),
      ]).toStrictEqual([1, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts on one Space holding one empty Panel, saves each change, and shows what it saved when it starts again",
    () =>
      Effect.gen(function* () {
        const first = yield* show;
        expect(shownIn(first.container)).toStrictEqual({ spaces: ["Space 1 *"], panels: [[]] });
        yield* Queue.offer(first.requests, {
          feature: "acme/todo/list",
          props: {},
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(first.container).panels[0]?.length === 1);
        yield* Queue.offer(first.requests, {
          feature: "acme/todo/item",
          props: { id: "1" },
          where: "space",
          caller: null,
        });
        yield* settled(() => shownIn(first.container).spaces.length === 2);
        const before = shownIn(first.container);
        expect(before).toStrictEqual({
          spaces: ["Space 1", "Space 2 *"],
          panels: [["acme/todo/item"]],
        });
        yield* stored((json) => json.includes("Space 2") && json.includes("acme/todo/item"));
        yield* first.close;

        const second = yield* show;
        expect(shownIn(second.container)).toStrictEqual(before);
        yield* Queue.offer(second.requests, {
          feature: "acme/todo/item",
          props: { id: "2" },
          where: "tab",
          caller: null,
        });
        yield* Queue.offer(second.requests, {
          feature: "acme/todo/item",
          props: { id: "3" },
          where: "tab",
          caller: null,
        });
        yield* Queue.offer(second.requests, {
          feature: "acme/todo/item",
          props: { id: "4" },
          where: "tab",
          caller: null,
        });
        yield* settled(() => shownIn(second.container).panels[0]?.length === 4);
        expect(shownIn(second.container).panels).toStrictEqual([
          ["acme/todo/item", "acme/todo/item", "acme/todo/item", "acme/todo/item"],
        ]);
        expect(document.querySelectorAll(".pico-tab").length).toBe(5);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows the Space and tab that already hold what a reveal asks for, and else opens it in the current Space as a tab",
    () =>
      Effect.gen(function* () {
        const { container, requests } = yield* show;
        const item = (id: string, where: OpenRequest["where"]): OpenRequest => ({
          feature: "acme/todo/item",
          props: { id },
          where,
          caller: null,
        });
        yield* Queue.offer(requests, item("1", "tab"));
        yield* Queue.offer(requests, item("2", "space"));
        yield* settled(() => shownIn(container).spaces.join() === "Space 1,Space 2 *");
        yield* Queue.offer(requests, item("1", "reveal"));
        yield* settled(() => shownIn(container).spaces.join() === "Space 1 *,Space 2");
        expect(shownIn(container).panels).toStrictEqual([["acme/todo/item"]]);
        yield* Queue.offer(requests, item("3", "reveal"));
        yield* settled(() => shownIn(container).panels[0]?.length === 2);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1 *", "Space 2"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts on one Space holding one empty Panel when the stored layout cannot be read",
    () =>
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore;
        for (const unreadable of unreadables) {
          yield* store.set(layoutKey, unreadable);
          const { container, close } = yield* show;
          expect(shownIn(container)).toStrictEqual({ spaces: ["Space 1 *"], panels: [[]] });
          yield* close;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "opens from a Panel's + menu, opened before the plugins arrive, a Feature with the props its schema decodes from none, as the tab Layout.open opens with those props, and offers no Feature whose props need a field",
    () =>
      Effect.gen(function* () {
        const { container, requests } = yield* show;
        const menuItems = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        container.querySelector<HTMLElement>('[aria-label="Open a tab"]')?.click();
        yield* settled(() => menuItems().length > 0);
        const items = menuItems();
        expect(items.map((item) => item.textContent)).toStrictEqual([
          "acme/todo/list",
          "acme/greet/hello",
        ]);
        items[1]?.click();
        yield* settled(() => document.body.textContent?.includes("Hello anonymous") === true);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        yield* Queue.offer(
          requests,
          requestOf(Layout.open(Greeting, { name: "anonymous", times: 1 })),
        );
        yield* Queue.offer(requests, requestOf(Layout.open(Greeting, { name: "Ada", times: 1 })));
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello", "acme/greet/hello"]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps keyboard focus on the + menu entry it was on when the plugin list changes, or on the first entry once that one is gone",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const [todoPlugin] = plugins;
        yield* Queue.offer(lists, plugins);
        const menuItems = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        container.querySelector<HTMLElement>('[aria-label="Open a tab"]')?.click();
        yield* settled(() => menuItems().length === 2);
        const before = menuItems();
        before[1]?.focus();

        yield* Queue.offer(lists, plugins);
        yield* settled(() => menuItems()[1] !== before[1]);
        expect(document.activeElement?.textContent).toBe("acme/greet/hello");

        yield* Queue.offer(lists, todoPlugin === undefined ? [] : [todoPlugin]);
        yield* settled(() => menuItems().length === 1);
        expect(document.activeElement?.textContent).toBe("acme/todo/list");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps keyboard focus in the Space strip on the control that was used, or on the current Space once the focused one is closed",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        const control = (label: string) =>
          [...container.querySelectorAll<HTMLElement>('[aria-label="Spaces"] button')].find(
            (button) => (button.getAttribute("aria-label") ?? button.textContent) === label,
          );
        const press = (label: string) => {
          control(label)?.focus();
          control(label)?.click();
        };
        const focused = () =>
          document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

        press("New Space");
        yield* settled(() => shownIn(container).spaces.length === 2);
        expect(focused()).toBe("New Space");

        press("Space 1");
        yield* settled(() => shownIn(container).spaces[0] === "Space 1 *");
        expect(focused()).toBe("Space 1");

        press("Close Space 1");
        yield* settled(() => shownIn(container).spaces.length === 1);
        expect(shownIn(container).spaces).toStrictEqual(["Space 2 *"]);
        expect(focused()).toBe("Space 2");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a Space's sidebar", () => {
  it.effect(
    "is picked from the button's menu among the Features plugins offer that need no props, shows apart from the Panels, and changes to another from the menu of its name, which checks the one shown",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        const toggle = toggleIn(container);
        yield* settled(() => !toggle.hidden);
        expect(sidebarIn(container)).toBeNull();
        expect(toggle.getAttribute("aria-pressed")).toBe("false");
        toggle.click();
        expect(entriesIn(container)).toStrictEqual([todoList, hello]);
        pick(container, hello);
        yield* settled(() => sidebarIn(container)?.[1] === "Hello anonymous");
        expect(sidebarIn(container)).toStrictEqual([hello, "Hello anonymous"]);
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(toggle.getAttribute("aria-pressed")).toBe("true");

        nameIn(container)?.click();
        expect(entriesIn(container)).toStrictEqual([todoList, `${hello} *`]);
        pick(container, todoList);
        yield* settled(() => sidebarIn(container)?.[1]?.includes("Loading…") === true);
        expect(sidebarIn(container)?.[0]).toBe(todoList);
        expect(document.querySelectorAll(".pico-tab").length).toBe(1);
        nameIn(container)?.click();
        expect(entriesIn(container).slice(0, 2)).toStrictEqual([`${todoList} *`, hello]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "moves focus in a menu with the arrow keys, wrapping, and to its first and last entry with Home and End",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        const toggle = toggleIn(container);
        yield* settled(() => !toggle.hidden);
        toggle.click();
        const focused = () => document.activeElement?.textContent;
        const press = (key: string) =>
          document.activeElement?.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true }),
          );
        expect(entriesIn(container)).toStrictEqual([todoList, hello]);
        expect(focused()).toBe(todoList);
        press("ArrowDown");
        expect(focused()).toBe(hello);
        press("ArrowDown");
        expect(focused()).toBe(todoList);
        press("ArrowUp");
        expect(focused()).toBe(hello);
        press("Home");
        expect(focused()).toBe(todoList);
        press("End");
        expect(focused()).toBe(hello);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "draws its icons in the color of their buttons and hides them from assistive technology",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        yield* settled(() => !toggleIn(container).hidden);
        const icons = [...container.querySelectorAll("button svg")];
        expect(icons.length).toBeGreaterThan(2);
        expect(icons.map((icon) => icon.getAttribute("aria-hidden"))).toStrictEqual(
          icons.map(() => "true"),
        );
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "names itself with a plain title while one sidebar is offered, and with the button of the menu of sidebars while two or more are",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins.slice(0, 1));
        const toggle = toggleIn(container);
        yield* settled(() => !toggle.hidden);
        toggle.click();
        pick(container, todoList);
        yield* settled(() => sidebarIn(container)?.[0] === todoList);
        const name = () =>
          container.querySelector(".pico-space-dock:not([hidden]) .pico-sidebar-name");
        expect([name()?.tagName, name()?.getAttribute("aria-haspopup")]).toStrictEqual([
          "H2",
          null,
        ]);

        yield* Queue.offer(lists, plugins);
        yield* settled(() => name()?.tagName === "BUTTON");
        expect(name()?.getAttribute("aria-haspopup")).toBe("menu");
        expect(name()?.textContent).toBe(todoList);

        yield* Queue.offer(lists, plugins.slice(0, 1));
        yield* settled(() => name()?.tagName === "H2");
        expect(name()?.textContent).toBe(todoList);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "closes the menu of its button in a Space with none when the last plugin with a sidebar leaves",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins);
        const toggle = toggleIn(container);
        yield* settled(() => !toggle.hidden);
        toggle.click();
        expect(entriesIn(container)).toStrictEqual([todoList, hello]);
        const menu = container.querySelector<HTMLElement>('[role="menu"]');
        expect(menu?.matches(":popover-open")).toBe(true);
        yield* Queue.offer(lists, []);
        yield* settled(() => toggle.hidden === true);
        expect(menu?.matches(":popover-open")).toBe(false);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "hides and shows for its own Space alone by the button and the shortcut, taking focus from inside it to the button, and a new Space starts with the sidebar of the Space it was made from, while one with none opens the menu by both",
    () =>
      Effect.gen(function* () {
        const { container, run } = yield* show;
        const toggle = toggleIn(container);
        yield* settled(() => !toggle.hidden);
        expect(toggle.getAttribute("aria-haspopup")).toBe("menu");
        expect(run(toggling)).toBe(true);
        expect(entriesIn(container)).toStrictEqual([todoList, hello]);
        pick(container, hello);
        expect(sidebarIn(container)?.[0]).toBe(hello);

        nameIn(container)?.focus();
        run(toggling);
        expect(sidebarIn(container)).toBeNull();
        expect(document.activeElement).toBe(toggle);
        expect(toggle.getAttribute("aria-pressed")).toBe("false");
        toggle.click();
        expect(sidebarIn(container)?.[0]).toBe(hello);

        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        expect(sidebarIn(container)?.[0]).toBe(hello);
        expect(toggle.getAttribute("aria-haspopup")).toBe("false");
        run(toggling);
        expect(sidebarIn(container)).toBeNull();
        container.querySelector<HTMLElement>(".pico-space-title")?.click();
        expect(sidebarIn(container)?.[0]).toBe(hello);
        expect(toggle.getAttribute("aria-pressed")).toBe("true");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows as saved until the first plugin list, leaves with its button while no plugin offers one, and is saved then as the user left it",
    () =>
      Effect.gen(function* () {
        const visible = (shown: boolean) => (json: string) => json.includes(`"visible":${shown}`);
        for (const hidden of [false, true] as const) {
          const first = yield* show;
          yield* settled(() => !toggleIn(first.container).hidden);
          if (sidebarIn(first.container) === null) {
            toggleIn(first.container).click();
            pick(first.container, hello);
          }
          if (hidden) toggleIn(first.container).click();
          yield* stored(visible(!hidden));
          yield* first.close;

          const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
          const { container, plugins, close, run } = yield* showWith(() => Stream.fromQueue(lists));
          const shown = () => ({
            sidebar: sidebarIn(container)?.[0],
            button: !toggleIn(container).hidden,
          });
          const asLeft = { sidebar: hidden ? undefined : hello, button: true };
          expect(shown()).toStrictEqual(asLeft);
          toggleIn(container).click();
          toggleIn(container).click();
          yield* Queue.offer(lists, []);
          yield* settled(() => toggleIn(container).hidden === true);
          expect(shown()).toStrictEqual({ sidebar: undefined, button: false });
          run(toggling);
          container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
          yield* stored((json) => json.includes("Space 2"));
          expect(yield* savedLayout).toContain(`"visible":${!hidden}`);
          container.querySelector<HTMLElement>('[aria-label="Close Space 2"]')?.click();
          yield* Queue.offer(lists, plugins);
          yield* settled(() => !toggleIn(container).hidden);
          expect(shown()).toStrictEqual(asLeft);
          yield* stored((json) => !json.includes("Space 2"));
          yield* close;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "gives the focus inside it to the current Space's chip when it leaves because no plugin offers one",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins);
        yield* settled(() => !toggleIn(container).hidden);
        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        toggleIn(container).click();
        pick(container, hello);
        nameIn(container)?.focus();
        yield* Queue.offer(lists, []);
        yield* settled(() => toggleIn(container).hidden === true);
        expect(document.activeElement?.textContent).toBe("Space 2");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "draws the check of the sidebar shown as an icon after its name, and no check on the others",
    () =>
      Effect.gen(function* () {
        const { container } = yield* show;
        yield* settled(() => !toggleIn(container).hidden);
        toggleIn(container).click();
        pick(container, hello);
        nameIn(container)?.click();
        const items = [...container.querySelectorAll<HTMLElement>('[role="menu"] button')];
        expect(
          items.map((item) => [item.textContent, item.lastElementChild?.tagName ?? null]),
        ).toStrictEqual([
          [todoList, null],
          [hello, "svg"],
        ]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "stays when its own plugin is gone but another offers one, says that no plugin provides it, and its menu checks none",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins);
        yield* settled(() => !toggleIn(container).hidden);
        toggleIn(container).click();
        pick(container, hello);
        nameIn(container)?.click();
        yield* Queue.offer(lists, plugins.slice(0, 1));
        yield* settled(() => sidebarIn(container)?.[1] === `no plugin provides ${hello}`);
        expect(sidebarIn(container)).toStrictEqual([hello, `no plugin provides ${hello}`]);
        expect(entriesIn(container)).toStrictEqual([todoList]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the end of the top bar", () => {
  it.effect(
    "shows each Feature a loaded plugin lists in its bar, with no props, and takes it away when the plugin leaves",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const inBar = () => container.querySelector(".pico-bar-end")?.textContent;
        yield* Queue.offer(lists, plugins);
        yield* settled(() => toggleIn(container).hidden === false);
        expect(inBar()).toBe("");
        const withBar = plugins.map((plugin) =>
          plugin._tag === "Loaded" && plugin.plugin === "acme/greet"
            ? { ...plugin, bar: [Greeting] }
            : plugin,
        );
        yield* Queue.offer(lists, withBar);
        yield* settled(() => inBar() === "Hello anonymous");
        yield* settled(() => false);
        expect(inBar()).toBe("Hello anonymous");
        expect(container.querySelector(".pico-bar")?.lastElementChild).toBe(
          container.querySelector(".pico-bar-end"),
        );
        let changes = 0;
        const observer = new MutationObserver(() => (changes += 1));
        observer.observe(container.querySelector(".pico-bar-end") as Node, { childList: true });
        yield* Queue.offer(
          lists,
          withBar.map((plugin) => ({ ...plugin })),
        );
        yield* settled(() => false);
        observer.disconnect();
        expect(changes).toBe(0);
        yield* Queue.offer(lists, plugins);
        yield* settled(() => inBar() === "");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("takes no element out of the bar that stays, when another joins or leaves", () =>
    Effect.gen(function* () {
      const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
      const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
      const withBar = (features: ReadonlyArray<typeof Greeting | typeof Letter>) =>
        plugins.map((plugin) =>
          plugin._tag === "Loaded" && plugin.plugin === "acme/greet"
            ? { ...plugin, bar: features }
            : plugin,
        );
      const end = () => container.querySelector(".pico-bar-end") as HTMLElement;
      yield* Queue.offer(lists, withBar([Greeting]));
      yield* settled(() => end()?.children.length === 1);
      const greeting = end().children[0];
      const removed: Array<Node> = [];
      new MutationObserver((records) => {
        for (const record of records) removed.push(...record.removedNodes);
      }).observe(end(), { childList: true });
      // A node that is put where it is takes a modal dialog in it out of the document in a browser.
      const moved: Array<Node> = [];
      const insert = end().insertBefore.bind(end());
      end().insertBefore = <T extends Node>(node: T, before: Node | null) => {
        moved.push(node);
        return insert(node, before);
      };

      yield* Queue.offer(lists, withBar([Letter, Greeting]));
      yield* settled(() => end().children.length === 2);
      expect([
        end().children[1] === greeting,
        removed.includes(greeting as Node),
        moved.includes(greeting as Node),
      ]).toStrictEqual([true, false, false]);
      yield* Queue.offer(lists, withBar([Letter]));
      yield* settled(() => end().children.length === 1 && end().children[0] !== greeting);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
