// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { FirstOpen, Theme, type UiHook } from "@usepico/ui/client";
import { type Plugin, PresetFailed } from "@usepico/ui-page/front-end";
import {
  aPreset,
  deviceStore,
  hello,
  layoutKey,
  offering,
  pick,
  settled,
  showWith,
  shownIn,
  stored,
  todoList,
} from "../../../../test/spaces.ts";

import {
  idle,
  click,
  blankPage,
  named,
  presetButtons,
  sidebarName,
  blanksOf,
  savedLayout,
  withChat,
  sideBeside,
  listing,
} from "../../../../test/presets-dom.ts";

describe("the first open", () => {
  // Long enough for what the action itself saves, and too short for any save that follows from a later change.
  const few = Effect.yieldNow.pipe(Effect.repeat({ times: 5 }));

  const firstOpen = (id: string | null) => [FirstOpen.on("extend", () => id)];

  it.effect(
    "lays out the preset the hook names once its plugin has loaded, saves nothing before, and shows no tab or sidebar of its own beforehand",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        expect(yield* savedLayout).toBeUndefined();
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Space 1 *"],
          panels: [[]],
        });
        expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(true);
        yield* Queue.offer(lists, offering([withChat], firstOpen("acme/todo/chat"), plugins));
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Space 1 *"],
          panels: [["acme/greet/hello"]],
        });
        expect(sidebarName(container)).toBe(todoList);
        yield* stored(
          (json) => json.includes("acme/greet/hello") && !json.includes('"blank":true'),
        );
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "waits while a plugin is still loading, and ends on the blank page, saved, when the hook names nothing or an id nobody offers once all have loaded",
    () =>
      Effect.gen(function* () {
        for (const hooks of [firstOpen(null), firstOpen("acme/nobody/offers"), []]) {
          const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
          const { container, plugins, close } = yield* showWith(() => Stream.fromQueue(lists));
          const loading: Plugin = {
            _tag: "Broken",
            plugin: "acme/slow",
            problem: "is still loading",
            loading: "slow",
          };
          yield* Queue.offer(lists, [...offering([withChat], hooks, plugins), loading]);
          yield* idle;
          expect(yield* savedLayout).toBeUndefined();
          expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(true);
          yield* Queue.offer(lists, offering([withChat], hooks, plugins));
          yield* stored((json) => json.includes('"blank":true'));
          expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(false);
          expect(shownIn(container).panels).toStrictEqual([[]]);
          yield* close;
          yield* (yield* KeyValueStore.KeyValueStore).clear;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "decides nothing while a plugin is still loading, even when the hook already names an offered preset, and follows the hook the loaded plugins end with",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const loading: Plugin = {
          _tag: "Broken",
          plugin: "acme/slow",
          problem: "is still loading",
          loading: "slow",
        };
        yield* Queue.offer(lists, [
          ...offering([withChat], firstOpen("acme/todo/chat"), plugins),
          loading,
        ]);
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(sidebarName(container)).toBeNull();
        yield* Queue.offer(lists, offering([withChat], firstOpen(null), plugins));
        yield* stored((json) => json.includes('"blank":true'));
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(sidebarName(container)).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "ends at the press of an opener, so a preset that finishes before the opener does adds nothing beside its tab",
    () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<void>();
        const slow = aPreset("slow", {
          sidebar: { feature: "acme/todo/list", props: {} },
          tabs: Effect.as(Deferred.await(ready), {
            main: [{ feature: "acme/todo/list", props: {} }],
          }),
        });
        const opener = {
          label: "New session",
          open: () =>
            Effect.as(Deferred.await(answered), {
              feature: "acme/greet/hello",
              props: {},
            }),
        };
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(
          lists,
          offering([slow], firstOpen("acme/todo/slow"), plugins, Stream.make([opener])),
        );
        yield* idle;
        const press = [...container.querySelectorAll<HTMLElement>(".pico-empty-action")].find(
          (each) => each.textContent === "New session",
        );
        expect(press).toBeDefined();
        press?.click();
        yield* few;
        expect(blanksOf(yield* savedLayout)).toStrictEqual([true]);
        yield* Deferred.succeed(ready, undefined);
        yield* idle;
        yield* Deferred.succeed(answered, undefined);
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        expect(sidebarName(container)).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "ends at the choice of a preset that fails, so the next list does not run the hook's preset over it",
    () =>
      Effect.gen(function* () {
        const broken = aPreset("broken", {
          label: "Broken",
          tabs: Effect.fail(new PresetFailed({ label: "Broken" })),
        });
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const loading: Plugin = {
          _tag: "Broken",
          plugin: "acme/slow",
          problem: "is still loading",
          loading: "slow",
        };
        yield* Queue.offer(lists, [
          ...offering([broken, withChat], firstOpen("acme/todo/chat"), plugins),
          loading,
        ]);
        yield* settled(() => named(container, "Broken") !== undefined);
        named(container, "Broken")?.click();
        yield* few;
        expect(blanksOf(yield* savedLayout)).toStrictEqual([true]);
        yield* Queue.offer(
          lists,
          offering([broken, withChat], firstOpen("acme/todo/chat"), plugins),
        );
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(sidebarName(container)).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("ends on the blank page, saved, when the first open's own preset fails", () =>
    Effect.gen(function* () {
      const broken = aPreset("broken", {
        label: "Broken",
        tabs: Effect.fail(new PresetFailed({ label: "Broken" })),
      });
      const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
      const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
      yield* Queue.offer(lists, offering([broken], firstOpen("acme/todo/broken"), plugins));
      yield* stored((json) => json.includes('"blank":true'));
      expect(shownIn(container).panels).toStrictEqual([[]]);
      expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(false);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "does not run the preset over what the user opened first, and stops one still running, which ends the draft it began",
    () =>
      Effect.gen(function* () {
        let began = 0;
        const exits: Array<string> = [];
        const slow = aPreset("slow", {
          tabs: Effect.gen(function* () {
            yield* Effect.addFinalizer((exit) =>
              Effect.sync(() => void exits.push(Exit.isSuccess(exit) ? "success" : "stopped")),
            );
            began += 1;
            return yield* Effect.never;
          }),
        });
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, offering([slow], firstOpen("acme/todo/slow"), plugins));
        yield* settled(() => began === 1);
        click(container, ".pico-panel-add");
        pick(container, hello);
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        yield* settled(() => exits.length === 1);
        expect(exits).toStrictEqual(["stopped"]);
        yield* Queue.offer(lists, offering([withChat], firstOpen("acme/todo/chat"), plugins));
        yield* idle;
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Space 1 *"],
          panels: [["acme/greet/hello"]],
        });
        expect(sidebarName(container)).toBeNull();
        expect(began).toBe(1);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "stops the preset still running for any change the user makes, a new Space, a name or a sidebar, and not only for a tab",
    () =>
      Effect.gen(function* () {
        for (const touch of ["space", "name", "sidebar"] as const) {
          const exits: Array<string> = [];
          const slow = aPreset("slow", {
            tabs: Effect.gen(function* () {
              yield* Effect.addFinalizer((exit) =>
                Effect.sync(() => void exits.push(Exit.isSuccess(exit) ? "success" : "stopped")),
              );
              return yield* Effect.never;
            }),
          });
          const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
          const { container, plugins, run, close } = yield* showWith(() => Stream.fromQueue(lists));
          yield* Queue.offer(lists, offering([slow], firstOpen("acme/todo/slow"), plugins));
          yield* idle;
          expect(exits).toStrictEqual([]);
          if (touch === "space") click(container, '[aria-label="New Space"]');
          else if (touch === "name") {
            const field = container.querySelector<HTMLInputElement>(".pico-empty-title");
            if (field === null) return yield* Effect.die("no name field");
            field.focus();
            field.value = "harbor";
            field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          } else {
            run("pico/ui/toggle-sidebar");
            pick(container, hello);
          }
          yield* settled(() => exits.length === 1);
          expect({ touch, exits }).toStrictEqual({ touch, exits: ["stopped"] });
          yield* close;
          yield* (yield* KeyValueStore.KeyValueStore).clear;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("saves a Space made from a preset with no tabs as no longer blank", () =>
    Effect.gen(function* () {
      const bare = aPreset("bare", {
        label: "Bare",
        sidebar: { feature: "acme/todo/list", props: {} },
      });
      const { container } = yield* showWith(listing([bare]));
      click(container, '[aria-label="New Space"]');
      yield* settled(() => named(container, "Bare") !== undefined);
      named(container, "Bare")?.click();
      yield* settled(() => blankPage(container) === null);
      yield* stored((json) => json.includes('"blank":false'));
      expect(blanksOf(yield* savedLayout)).toStrictEqual([true, false]);
      expect(container.querySelector(".pico-empty-line")?.textContent).toBe(
        `Open something from ${todoList} on the left`,
      );
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "starts from the layout a start before presets saved, with no preset run and no blank page",
    () =>
      Effect.gen(function* () {
        let runs = 0;
        const counting = aPreset("count", {
          tabs: Effect.sync(() => ({ main: ((runs += 1), []) })),
        });
        const store = yield* KeyValueStore.KeyValueStore;
        yield* store.set(
          layoutKey,
          '{"current":"space-1","spaces":[{"id":"space-1","title":"Mine","dock":{"grid":{"root":{"type":"branch","data":[{"type":"leaf","data":{"views":[],"id":"1"},"size":100}],"size":100},"width":100,"height":100,"orientation":"HORIZONTAL"},"panels":{},"activeGroup":"1"},"recent":[]}]}',
        );
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, offering([counting], firstOpen("acme/todo/count"), plugins));
        yield* idle;
        expect(shownIn(container)).toStrictEqual({
          spaces: ["Mine *"],
          panels: [[]],
        });
        expect(blankPage(container)).toBeNull();
        expect(runs).toBe(0);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  const slowList = (plugins: ReadonlyArray<Plugin>) =>
    [
      ...offering([withChat], firstOpen("acme/todo/chat"), plugins),
      { _tag: "Broken", plugin: "acme/slow", problem: "is still loading", loading: "slow" },
    ] satisfies ReadonlyArray<Plugin>;

  it.effect(
    "ends at the first input in the Space's name field, saves, keeps the text and the focus, and does not lay the preset out over it",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, slowList(plugins));
        yield* idle;
        const field = () => container.querySelector<HTMLInputElement>(".pico-empty-title");
        field()?.focus();
        field()?.dispatchEvent(new Event("focus"));
        expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(true);
        const typing = field();
        if (typing !== null) typing.value = "Notes";
        typing?.dispatchEvent(new Event("input", { bubbles: true }));
        yield* few;
        expect(blanksOf(yield* savedLayout)).toStrictEqual([true]);
        yield* Queue.offer(lists, offering([withChat], firstOpen("acme/todo/chat"), plugins));
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(sidebarName(container)).toBeNull();
        expect(field()?.value).toBe("Notes");
        expect(document.activeElement).toBe(field());
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "keeps the text typed in the Space's name field when the list of plugins changes what the page offers",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, offering([], [], plugins));
        yield* idle;
        const field = () => container.querySelector<HTMLInputElement>(".pico-empty-title");
        field()?.focus();
        const typing = field();
        if (typing !== null) typing.value = "Notes";
        yield* Queue.offer(lists, offering([withChat], [], plugins));
        yield* settled(() => named(container, "Chat") !== undefined);
        expect(field()?.value).toBe("Notes");
        expect(document.activeElement).toBe(field());
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "ends when the strip's rename field opens, saves, and does not lay the preset out over it",
    () =>
      Effect.gen(function* () {
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, slowList(plugins));
        yield* idle;
        container
          .querySelector<HTMLElement>('[data-key^="title "]')
          ?.dispatchEvent(new Event("dblclick", { bubbles: true }));
        const rename = () => container.querySelector<HTMLInputElement>(".pico-space-rename");
        expect(rename()).not.toBeNull();
        yield* few;
        expect(blanksOf(yield* savedLayout)).toStrictEqual([true]);
        const typing = rename();
        if (typing !== null) typing.value = "Work";
        yield* Queue.offer(lists, offering([withChat], firstOpen("acme/todo/chat"), plugins));
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(rename()?.value).toBe("Work");
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("the first open over a plugin that gives its handlers as a Stream", () => {
  const firstOpen = (id: string | null) => [FirstOpen.on("extend", () => id)];
  const handlersGiven = SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
  const loading: Plugin = {
    _tag: "Broken",
    plugin: "acme/slow",
    problem: "is still loading",
    loading: "slow",
  };

  it.effect(
    "counts the handlers the Stream gave while it waited for another plugin, and lays the preset out once that one has loaded",
    () =>
      Effect.gen(function* () {
        const given = yield* handlersGiven;
        const live = SubscriptionRef.changes(given);
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, [...offering([withChat], live, plugins), loading]);
        yield* idle;
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/chat"));
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        yield* Queue.offer(lists, offering([withChat], live, plugins));
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        expect(sidebarName(container)).toBe(todoList);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("does not wait for a Stream that has given nothing", () =>
    Effect.gen(function* () {
      const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
      const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
      const live = SubscriptionRef.changes(yield* handlersGiven);
      yield* Queue.offer(lists, offering([withChat], live, plugins));
      yield* stored((json) => json.includes('"blank":true'));
      expect(blankPage(container)?.parentElement?.hasAttribute("data-pending")).toBe(false);
      expect(shownIn(container).panels).toStrictEqual([[]]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "does not lay the Space out again for a value that comes after it settled, and lists the preset it names first in an empty Panel",
    () =>
      Effect.gen(function* () {
        const given = yield* handlersGiven;
        yield* SubscriptionRef.set(given, firstOpen(null));
        const beside = { ...sideBeside, id: "acme/todo/beside", label: "Beside" };
        const { container } = yield* showWith((plugins) =>
          Stream.make(offering([beside, withChat], SubscriptionRef.changes(given), plugins)),
        );
        yield* stored((json) => json.includes('"blank":true'));
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/chat"));
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        expect(blanksOf(yield* savedLayout)).toStrictEqual([true]);
        click(container, '[aria-label="New Space"]');
        yield* settled(() => presetButtons(container).length === 2);
        expect(
          presetButtons(container).map((button) => button.textContent?.slice(0, 4)),
        ).toStrictEqual(["Chat", "Besi"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  // A preset whose tabs wait for release, counting how often its tabs began and how they ended.
  const waiting = (release: Deferred.Deferred<void>, began: Array<string>, ended: Array<string>) =>
    aPreset("a", {
      tabs: Effect.gen(function* () {
        yield* Effect.addFinalizer((exit) =>
          Effect.sync(() => void ended.push(Exit.isSuccess(exit) ? "laid out" : "stopped")),
        );
        began.push("a");
        yield* Deferred.await(release);
        return { main: [{ feature: "acme/todo/list", props: {} }] };
      }),
    });

  it.effect(
    "lays out only the preset the Stream named last while the first one still prepares its tabs, and stops the first",
    () =>
      Effect.gen(function* () {
        const given = yield* handlersGiven;
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/a"));
        const release = yield* Deferred.make<void>();
        const began: Array<string> = [];
        const ended: Array<string> = [];
        const { container } = yield* showWith((plugins) =>
          Stream.make(
            offering(
              [waiting(release, began, ended), withChat],
              SubscriptionRef.changes(given),
              plugins,
            ),
          ),
        );
        yield* settled(() => began.length === 1);
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/chat"));
        yield* settled(() => ended.length === 1);
        expect(ended).toStrictEqual(["stopped"]);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        expect(began).toStrictEqual(["a"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "prepares the first preset once while a change of another handler gives the same id again",
    () =>
      Effect.gen(function* () {
        const given = yield* handlersGiven;
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/a"));
        const release = yield* Deferred.make<void>();
        const began: Array<string> = [];
        const ended: Array<string> = [];
        const { container } = yield* showWith((plugins) =>
          Stream.make(
            offering([waiting(release, began, ended)], SubscriptionRef.changes(given), plugins),
          ),
        );
        yield* settled(() => began.length === 1);
        yield* SubscriptionRef.set(given, [
          ...firstOpen("acme/todo/a"),
          Theme.on("filter", (tokens) => tokens),
        ]);
        yield* idle;
        expect(began).toStrictEqual(["a"]);
        expect(ended).toStrictEqual([]);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(ended).toStrictEqual(["laid out"]);
        expect(began).toStrictEqual(["a"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "stops the first preset when the Stream names another while a plugin still loads, and lays the other out once that plugin has loaded",
    () =>
      Effect.gen(function* () {
        const given = yield* handlersGiven;
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/a"));
        const release = yield* Deferred.make<void>();
        const began: Array<string> = [];
        const ended: Array<string> = [];
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins } = yield* showWith(() => Stream.fromQueue(lists));
        const live = SubscriptionRef.changes(given);
        const offered = [waiting(release, began, ended), withChat];
        yield* Queue.offer(lists, offering(offered, live, plugins));
        yield* settled(() => began.length === 1);
        yield* Queue.offer(lists, [...offering(offered, live, plugins), loading]);
        yield* idle;
        yield* SubscriptionRef.set(given, firstOpen("acme/todo/chat"));
        yield* settled(() => ended.length === 1);
        expect(ended).toStrictEqual(["stopped"]);
        yield* Deferred.succeed(release, undefined);
        yield* idle;
        expect(shownIn(container).panels).toStrictEqual([[]]);
        yield* Queue.offer(lists, offering(offered, live, plugins));
        yield* settled(() => shownIn(container).panels[0]?.length === 1);
        expect(shownIn(container).panels).toStrictEqual([["acme/greet/hello"]]);
        expect(began).toStrictEqual(["a"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
