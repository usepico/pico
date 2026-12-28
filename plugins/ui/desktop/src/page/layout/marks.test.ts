// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import {
  deviceStore,
  layoutKey,
  settled,
  showWith,
  stored,
  todoList,
} from "../../../test/spaces.ts";

// The window over acme/todo, whose list is called Todos and marked unsaved while `unsaved` says so.
const marked = Effect.gen(function* () {
  const unsaved = yield* SubscriptionRef.make(false);
  const name = yield* SubscriptionRef.make("Todos");
  const failing = yield* SubscriptionRef.make(false);
  const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
  const window = yield* showWith(() => Stream.fromQueue(lists));
  const plugins = window.plugins.map((plugin): Plugin =>
    plugin._tag === "Broken" || plugin.plugin !== "acme/todo"
      ? plugin
      : {
          ...plugin,
          titles: [{ key: `feature/${todoList}`, of: () => SubscriptionRef.changes(name) }],
          marks: [
            {
              key: `feature/${todoList}`,
              of: () =>
                Stream.mapEffect(SubscriptionRef.changes(unsaved), (value) =>
                  Effect.andThen(SubscriptionRef.get(failing), (fails) =>
                    fails ? Effect.fail("no") : Effect.succeed(value ? "unsaved" : null),
                  ),
                ),
            },
          ],
        },
  );
  const tab = () => window.container.querySelector(".dv-tab");
  const seen = () => [
    tab()?.querySelector(".dv-default-tab")?.hasAttribute("data-unsaved"),
    tab()?.getAttribute("aria-label"),
  ];
  const shows = (expected: ReturnType<typeof seen>) =>
    Effect.gen(function* () {
      yield* settled(() => JSON.stringify(seen()) === JSON.stringify(expected));
      expect(seen()).toStrictEqual(expected);
    });
  const ask = Queue.offer(window.requests, {
    feature: todoList,
    props: {},
    where: "tab",
    caller: null,
  } satisfies OpenRequest);
  return {
    ...window,
    load: Queue.offer(lists, plugins),
    unload: Queue.offer(lists, []),
    unsaved: (value: boolean) => SubscriptionRef.set(unsaved, value),
    rename: (value: string) => SubscriptionRef.set(name, value),
    fail: SubscriptionRef.set(failing, true),
    ask,
    shows,
  };
});

describe("the mark of a tab in the window", () => {
  it.effect(
    "makes the accessible name of the tab say unsaved changes while its plugin says so, also after the title changes, and no longer once it says null, without writing the title or the layout",
    () =>
      Effect.gen(function* () {
        const window = yield* marked;
        yield* window.load;
        yield* window.ask;
        yield* window.shows([false, "Todos"]);
        yield* window.unsaved(true);
        yield* window.shows([true, "Todos, unsaved changes"]);
        yield* window.rename("Todo list");
        yield* window.shows([true, "Todo list, unsaved changes"]);
        yield* stored((json) => json.includes("Todo list"));
        const kept = yield* (yield* KeyValueStore.KeyValueStore).get(layoutKey);
        expect(kept).toContain("Todo list");
        expect(kept).not.toContain("unsaved");
        expect(kept).not.toContain("tabComponent");
        yield* window.unsaved(false);
        yield* window.shows([false, "Todo list"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "goes with a failure of the mark's stream and with its plugin, and comes back with the plugin",
    () =>
      Effect.gen(function* () {
        const window = yield* marked;
        yield* window.load;
        yield* window.ask;
        yield* window.unsaved(true);
        yield* window.shows([true, "Todos, unsaved changes"]);
        yield* window.unload;
        yield* window.shows([false, "Todos"]);
        yield* window.load;
        yield* window.shows([true, "Todos, unsaved changes"]);
        yield* window.fail;
        yield* window.unsaved(false);
        yield* window.shows([false, "Todos"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("stays on a tab dropped on another Space, which dockview makes anew", () =>
    Effect.gen(function* () {
      const window = yield* marked;
      yield* window.load;
      yield* window.ask;
      yield* window.unsaved(true);
      yield* window.shows([true, "Todos, unsaved changes"]);
      const add = window.container.querySelector<HTMLElement>(".pico-space-add");
      add?.click();
      yield* settled(() => window.container.querySelectorAll(".pico-space-title").length === 2);
      const [first, second] = [...window.container.querySelectorAll<HTMLElement>(".pico-space")];
      first?.querySelector<HTMLElement>(".pico-space-title")?.click();
      yield* settled(() => window.container.querySelector(".dv-tab") !== null);
      const tab = window.container.querySelector(".dv-tab");
      tab?.dispatchEvent(new Event("dragstart", { bubbles: true }));
      second?.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
      second?.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
      const docks = () => [...window.container.querySelectorAll(".pico-space-dock")];
      const tabsIn = () => docks().map((dock) => dock.querySelectorAll(".dv-tab").length);
      yield* settled(() => tabsIn()[0] === 0);
      expect(tabsIn()).toStrictEqual([0, 1]);
      yield* window.shows([true, "Todos, unsaved changes"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
