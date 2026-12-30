// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { type ShownTab, type UiPlugin } from "@usepico/ui/client";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import {
  deviceStore,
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

const ada = { feature: hello, props: { name: "Ada", times: "1" } };
const eve = { feature: hello, props: { name: "Eve", times: "1" } };
const nameOf = ({ props }: ShownTab) =>
  typeof props === "object" && props !== null && "name" in props ? props.name : undefined;
const todos = { feature: todoList, props: {} };

describe("what plugins hear of the window's tabs", () => {
  it.effect(
    "puts a tab asked for from an open tab beside that tab's Panel, which a request with no tab to start from does not",
    () =>
      Effect.gen(function* () {
        const { container, requests, told } = yield* show;
        yield* Queue.offer(requests, { ...todos, where: "tab", caller: null });
        yield* Queue.offer(requests, { ...ada, where: "beside", caller: null });
        yield* settled(() => shownIn(container).panels.length === 2);
        expect(shownIn(container).panels).toStrictEqual([[todoList], [hello]]);
        yield* settled(() => told.at(-1)?.near.length === 2);
        expect(told.at(-1)?.panel).toStrictEqual([ada]);
        yield* Queue.offer(requests, { ...eve, where: "beside", caller: null });
        yield* settled(() => shownIn(container).panels[0]?.length === 2);
        expect(shownIn(container).panels).toStrictEqual([[todoList, hello], [hello]]);
        yield* Queue.offer(requests, {
          feature: hello,
          props: { name: "Zoe", times: "1" },
          where: "beside",
          caller: null,
          from: eve,
        });
        yield* settled(() => shownIn(container).panels[1]?.length === 2);
        expect(shownIn(container).panels).toStrictEqual([
          [todoList, hello],
          [hello, hello],
        ]);
        yield* Queue.offer(requests, {
          feature: hello,
          props: { name: "Max", times: "1" },
          where: "replace",
          caller: null,
          from: eve,
        });
        yield* settled(() => told.at(-1)?.near.some((tab) => nameOf(tab) === "Max") === true);
        expect(told.at(-1)?.near.some((tab) => nameOf(tab) === "Eve")).toBe(false);
        expect(shownIn(container).panels).toStrictEqual([
          [todoList, hello],
          [hello, hello],
        ]);
        expect(told.length).toBeGreaterThan(0);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "names the sidebar the current Space is set to show, also while it is hidden, and none in a Space that has none",
    () =>
      Effect.gen(function* () {
        const { container, told, run } = yield* show;
        const sidebar = () => told.at(-1)?.sidebar?.feature ?? null;
        const toggle = () => container.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]');
        yield* settled(() => toggle()?.hidden === false);
        toggle()?.click();
        pick(container, hello);
        yield* settled(() => sidebar() === hello);
        run("pico/ui/toggle-sidebar");
        yield* settled(() => false);
        expect(sidebar()).toBe(hello);
        container.querySelector<HTMLElement>('[aria-label="New Space"]')?.click();
        yield* settled(() => sidebar() === null);
        container.querySelector<HTMLElement>(".pico-space-title")?.click();
        yield* settled(() => sidebar() === hello);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "is the tabs of each Panel of the current Space, the active one first, beside those of other Spaces, from the restored layout on, and never without a tab that is there before and after a change",
    () =>
      Effect.gen(function* () {
        const first = yield* show;
        const ask = (tab: ShownTab, where: OpenRequest["where"]) =>
          Queue.offer(first.requests, { ...tab, where, caller: null });
        const last = () => first.told.at(-1);
        yield* settled(() => first.told.length > 0);
        expect(first.told[0]).toStrictEqual({ near: [], others: [], panel: [], sidebar: null });
        yield* ask(todos, "tab");
        yield* ask(ada, "tab");
        yield* settled(() => last()?.near.length === 2);
        expect(last()).toStrictEqual({
          near: [ada, todos],
          others: [],
          panel: [ada, todos],
          sidebar: null,
        });
        first.told.length = 0;
        yield* ask(eve, "reuse");
        yield* settled(() => last()?.near[0]?.props === eve.props);
        for (const { near } of first.told) expect([ada, eve]).toContainEqual(near[0]);
        expect(last()).toStrictEqual({
          near: [eve, todos],
          others: [],
          panel: [eve, todos],
          sidebar: null,
        });
        yield* ask(ada, "space");
        yield* settled(() => last()?.others.length === 2);
        expect(last()).toStrictEqual({
          near: [ada],
          others: [eve, todos],
          panel: [ada],
          sidebar: null,
        });
        yield* stored((json) => json.includes("Space 2"));
        yield* first.close;

        const second = yield* show;
        yield* settled(() => second.told.length > 0);
        expect(second.told[0]).toStrictEqual({
          near: [ada],
          others: [eve, todos],
          panel: [ada],
          sidebar: null,
        });
        yield* second.close;
        yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) => store.set(layoutKey, "{"));
        const fresh = yield* show;
        yield* settled(() => fresh.told.length > 0);
        expect(fresh.told[0]).toStrictEqual({ near: [], others: [], panel: [], sidebar: null });
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "is at last the tabs as they are now, also when the user goes to and fro between Spaces while a plugin is busy with an earlier value",
    () =>
      Effect.gen(function* () {
        const { container, requests, tabs, told } = yield* show;
        yield* Stream.runForEach(Stream.fromPubSub(tabs), () => Effect.never).pipe(
          Effect.forkScoped,
        );
        yield* Queue.offer(requests, { ...todos, where: "tab", caller: null });
        yield* Queue.offer(requests, { ...ada, where: "space", caller: null });
        yield* settled(() => told.at(-1)?.near[0]?.feature === hello);
        yield* settled(() => false);
        const press = (title: string) =>
          [...container.querySelectorAll<HTMLElement>(".pico-space-title")]
            .find(({ textContent }) => textContent === title)
            ?.click();
        for (const title of ["Space 1", "Space 2", "Space 1"]) press(title);
        yield* settled(() => false);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1 *", "Space 2"]);
        expect(told.at(-1)).toStrictEqual({
          near: [todos],
          others: [ada],
          panel: [todos],
          sidebar: null,
        });
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "goes to an opener for its Panel alone, whose entry stands above the Features for as long as the plugin offers it and opens what it answers in that Panel",
    () =>
      Effect.gen(function* () {
        const asked: Array<ReadonlyArray<ShownTab>> = [];
        const opener: UiPlugin.Opener = {
          label: "New greeting",
          open: (panel) =>
            Effect.sync(() => {
              asked.push(panel);
              return eve;
            }),
        };
        const openers = yield* Queue.unbounded<ReadonlyArray<UiPlugin.Opener>>();
        const { container, requests } = yield* showWith((plugins) =>
          Stream.make(
            plugins.map((plugin) =>
              plugin.plugin === "acme/greet" && plugin._tag === "Loaded"
                ? { ...plugin, openers: Stream.fromQueue(openers) }
                : plugin,
            ),
          ),
        );
        const menuItems = () =>
          [...container.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
        yield* Queue.offer(requests, { ...todos, where: "tab", caller: null });
        yield* Queue.offer(requests, { ...ada, where: "beside", caller: null });
        yield* settled(() => shownIn(container).panels.length === 2);
        const plus = [...container.querySelectorAll<HTMLElement>('[aria-label="Open a tab"]')];
        plus[0]?.click();
        yield* settled(() => menuItems().length === 2);
        expect(menuItems()).toStrictEqual([todoList, hello]);
        yield* Queue.offer(openers, [opener]);
        yield* settled(() => menuItems().length === 3);
        expect(menuItems()).toStrictEqual(["New greeting", todoList, hello]);
        pick(container, "New greeting");
        yield* settled(() => shownIn(container).panels[0]?.length === 2);
        expect(asked).toStrictEqual([[todos]]);
        expect(shownIn(container).panels).toStrictEqual([[todoList, hello], [hello]]);
        yield* Queue.offer(openers, []);
        yield* settled(() => menuItems().length === 2);
        expect(menuItems()).toStrictEqual([todoList, hello]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps the entries of the other plugins, follows the plugin list and opens the next entry pressed when the openers of one plugin or an entry of it fail",
    () =>
      Effect.gen(function* () {
        const opener = (label: string, open: UiPlugin.Opener["open"]) => ({ label, open });
        const thrown = () => {
          throw new Error("the entry is broken");
        };
        const failing = yield* Deferred.make<void>();
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const withOpeners = plugins.map((plugin) =>
          plugin._tag === "Broken"
            ? plugin
            : {
                ...plugin,
                openers:
                  plugin.plugin === "acme/greet"
                    ? Stream.concat(
                        Stream.make([
                          opener("Throws", thrown),
                          opener("Dies", () => Effect.sync(thrown)),
                        ]),
                        Stream.fromEffect(
                          Effect.andThen(Deferred.await(failing), Effect.die("it broke")),
                        ),
                      )
                    : Stream.make([opener("New todo list", () => Effect.succeed(todos))]),
              },
        );
        const items = () =>
          [...container.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
        yield* Queue.offer(lists, withOpeners);
        container.querySelector<HTMLElement>('[aria-label="Open a tab"]')?.click();
        yield* settled(() => items().length === 5);
        expect(items()).toStrictEqual(["New todo list", "Throws", "Dies", todoList, hello]);
        for (const label of ["Throws", "Dies"]) {
          pick(container, label);
          yield* settled(() => false);
        }
        pick(container, "New todo list");
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([[todoList]]);

        yield* Deferred.succeed(failing, undefined);
        yield* settled(() => items().length === 3);
        expect(items()).toStrictEqual(["New todo list", todoList, hello]);
        yield* Queue.offer(
          lists,
          withOpeners.filter(({ plugin }) => plugin !== "acme/greet"),
        );
        yield* settled(() => items().length === 2);
        expect(items()).toStrictEqual(["New todo list", todoList]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the focus after Layout.open", () => {
  const activation = (isActive: boolean) =>
    Object.assign(navigator, { userActivation: { isActive } });
  const elsewhere = (tag: "button" | "textarea") => {
    const element = document.createElement(tag);
    element.textContent = "elsewhere";
    document.body.append(element);
    element.focus();
    return element;
  };
  const focused = () => document.activeElement?.getAttribute("aria-label");
  // The time in which the window looks for a field, on the test clock.
  const looked = Effect.andThen(Effect.yieldNow, TestClock.adjust("20 millis")).pipe(
    Effect.repeat({ times: 100 }),
  );

  it.effect(
    "goes to the field with data-autofocus of the tab the person opened, and stays where it is while the person types elsewhere, when the person did nothing, and once the person moved it",
    () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { requests, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const ask = (tab: ShownTab) =>
          Queue.offer(requests, { ...tab, where: "reuse", caller: null });

        activation(true);
        elsewhere("button");
        yield* ask(ada);
        yield* Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));
        const moved = elsewhere("button");
        yield* Queue.offer(lists, plugins);
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        yield* looked;
        expect(document.activeElement).toBe(moved);

        yield* ask(eve);
        yield* settled(() => document.body.textContent?.includes("Hello Eve") === true);
        yield* looked;
        expect(focused()).toBe("Greeting");

        const typed = elsewhere("textarea");
        yield* ask(ada);
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        yield* looked;
        expect(document.activeElement).toBe(typed);

        activation(false);
        const button = elsewhere("button");
        yield* ask(eve);
        yield* settled(() => document.body.textContent?.includes("Hello Eve") === true);
        yield* looked;
        expect(document.activeElement).toBe(button);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "goes to the field of a tab that asked for the focus, from a field the person types in or from elsewhere in the tab, where a tab that did not ask leaves it",
    () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { requests, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins);
        yield* Queue.offer(requests, { ...ada, where: "reuse", caller: null });
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        yield* looked;

        activation(false);
        elsewhere("textarea");
        yield* Queue.offer(requests, { ...ada, where: "tab", caller: null, focus: true });
        yield* looked;
        expect(focused()).toBe("Greeting");

        elsewhere("textarea");
        yield* Queue.offer(requests, { ...ada, props: eve.props, where: "reveal", caller: null });
        yield* looked;
        expect(focused()).toBe("Greeting");

        activation(true);
        elsewhere("textarea");
        yield* Queue.offer(requests, { ...ada, where: "tab", caller: null });
        yield* looked;
        expect(focused()).not.toBe("Greeting");

        activation(false);
        const field = document.querySelector<HTMLElement>('[aria-label="Greeting"]');
        const inTab = document.createElement("button");
        field?.parentElement?.append(inTab);
        inTab.focus();
        yield* Queue.offer(requests, { ...ada, where: "tab", caller: null });
        yield* looked;
        expect(document.activeElement).toBe(inTab);
        yield* Queue.offer(requests, { ...ada, focus: true, where: "tab", caller: null });
        yield* looked;
        expect(focused()).toBe("Greeting");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "leaves a focus inside a tab that has no field asking for it where it is, also when the focus is asked for, and falls back to the page only from the page",
    () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
        const { container, requests } = yield* show;
        activation(false);
        yield* Queue.offer(requests, { ...todos, where: "tab", caller: null });
        yield* settled(() => container.querySelector(".pico-tab") !== null);
        yield* looked;
        const inTab = document.createElement("button");
        container.querySelector(".pico-tab")?.append(inTab);
        inTab.focus();
        yield* Queue.offer(requests, { ...todos, focus: true, where: "tab", caller: null });
        yield* looked;
        expect(document.activeElement).toBe(inTab);

        inTab.blur();
        expect(document.activeElement).toBe(document.body);
        yield* Queue.offer(requests, { ...todos, focus: true, where: "tab", caller: null });
        yield* looked;
        expect(document.activeElement).not.toBe(document.body);
        expect(container.contains(document.activeElement)).toBe(true);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "leaves a focus the person gave a field with a click after a key asked for the tab, and takes it again from the next key",
    () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { requests, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, plugins);
        activation(false);
        const typed = elsewhere("textarea");
        const ask = Queue.offer(requests, { ...ada, where: "tab", caller: null, focus: true });

        typed.dispatchEvent(new Event("keydown", { bubbles: true }));
        const clicked = elsewhere("textarea");
        clicked.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        yield* ask;
        yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
        yield* looked;
        expect(document.activeElement).toBe(clicked);

        clicked.dispatchEvent(new Event("keydown", { bubbles: true }));
        yield* ask;
        yield* looked;
        expect(focused()).toBe("Greeting");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("goes to that field also when a slow computer takes five seconds to show it", () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => activation(false)));
      const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
      const { requests, plugins } = yield* showWith(() => Stream.fromQueue(lists));
      activation(true);
      elsewhere("button");
      yield* Queue.offer(requests, { ...ada, where: "reuse", caller: null });
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));
      yield* TestClock.adjust("5 seconds");
      yield* Queue.offer(lists, plugins);
      yield* settled(() => document.body.textContent?.includes("Hello Ada") === true);
      yield* looked;
      expect(focused()).toBe("Greeting");
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
