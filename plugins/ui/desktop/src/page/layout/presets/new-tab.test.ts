// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import {
  NewTab,
  type UiPlugin,
  type NewTabRequest,
  PanelId,
  type ShownTab,
} from "@usepico/ui/client";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import {
  deviceStore,
  layoutKey,
  entriesIn,
  pick,
  settled,
  showWith,
  shownIn,
} from "../../../../test/spaces.ts";

const asked: Array<NewTabRequest> = [];

// The first plugin of the list, whose hook names the id as given, and which offers the opener New item once
// opening is set. gate holds the opener back until it is done.
const picking =
  (
    named: string | null,
    opening = false,
    gate?: Deferred.Deferred<void>,
    throwing = false,
    given?: Array<ReadonlyArray<ShownTab>>,
  ) =>
  (plugins: ReadonlyArray<Plugin>) =>
    Stream.make(
      plugins.map((plugin, at) =>
        at === 0 && plugin._tag === "Loaded"
          ? {
              ...plugin,
              hooks: [
                NewTab.on("final", () => named),
                ...(throwing ? [NewTab.on("final", () => 7 as never)] : []),
              ],
              openers: opening
                ? Stream.make([
                    {
                      label: "New item",
                      open: (tabs: ReadonlyArray<ShownTab>) =>
                        Effect.as(
                          Effect.sync(() => void given?.push(tabs)).pipe(
                            Effect.andThen(gate === undefined ? Effect.void : Deferred.await(gate)),
                          ),
                          {
                            feature: "acme/todo/item",
                            props: { id: "7" },
                          },
                        ),
                    },
                  ])
                : Stream.empty,
            }
          : plugin,
      ),
    );

const item = (id: string, where: OpenRequest["where"], into?: PanelId): OpenRequest => ({
  feature: "acme/todo/item",
  props: { id },
  where,
  caller: null,
  ...(into === undefined ? {} : { into }),
});

const plusOf = (container: HTMLElement, at: number) => {
  const buttons = container.querySelectorAll<HTMLElement>(
    '.pico-space-dock:not([hidden]) [aria-label="Open a tab"]',
  );
  const button = buttons[at];
  if (button === undefined) throw new Error(`no + on Panel ${at}`);
  return button;
};

// The plugins have arrived once the fibers that read their list have had their turn.
const idle = Effect.yieldNow.pipe(Effect.repeat({ times: 200 }));

const hooked = (hooks: UiPlugin.Handlers, plugins: ReadonlyArray<Plugin>) =>
  plugins.map((plugin, at) =>
    at === 0 && plugin._tag === "Loaded" ? { ...plugin, hooks } : plugin,
  );

const naming = (id: string | null) => [NewTab.on("final", () => id)];

// A component that listens for the id until the returned fiber is interrupted.
const listening = (listen: (id: string) => Stream.Stream<NewTabRequest>, id: string) =>
  Effect.gen(function* () {
    const fiber = yield* Stream.runForEach(listen(id), (request) =>
      Effect.sync(() => void asked.push(request)),
    ).pipe(Effect.forkScoped);
    yield* idle;
    return fiber;
  });

const twoPanels = (requests: Queue.Enqueue<OpenRequest>, container: HTMLElement) =>
  Effect.gen(function* () {
    yield* Queue.offer(requests, item("1", "tab"));
    yield* Queue.offer(requests, item("2", "beside"));
    yield* settled(() => shownIn(container).panels.length === 2);
    yield* idle;
  });

const panelAsked = (container: HTMLElement, at: number) =>
  Effect.gen(function* () {
    const before = asked.length;
    plusOf(container, at).click();
    yield* settled(() => asked.length > before);
    const panel = asked[before]?.panel;
    if (panel === undefined) return yield* Effect.die("no request");
    return panel;
  });

const menuRows = ["acme/todo/list", "acme/greet/hello"];

describe("a click on the + of a Panel", () => {
  it.effect(
    "shows the menu while the hook names nothing, or an id that no component listens for",
    () =>
      Effect.gen(function* () {
        for (const [named, listens] of [
          [null, "acme/todo/box"],
          ["acme/todo/box", "acme/other/box"],
          ["acme/todo/box", null],
        ] as const) {
          asked.length = 0;
          const { container, close, listen } = yield* showWith(picking(named));
          if (listens !== null) yield* listening(listen, listens);
          yield* idle;
          plusOf(container, 0).click();
          yield* settled(() => entriesIn(container).length > 0);
          expect(entriesIn(container)).toStrictEqual(menuRows);
          expect(asked).toStrictEqual([]);
          yield* close;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("gives the request once to the listener, with no menu and no tab", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const right = yield* panelAsked(container, 1);
      expect(asked).toHaveLength(1);
      expect(entriesIn(container)).toStrictEqual([]);
      expect(shownIn(container).panels).toStrictEqual([["acme/todo/item"], ["acme/todo/item"]]);
      expect(yield* panelAsked(container, 0)).not.toBe(right);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("gives the tabs of the Panel that asked, whichever Panel is in use", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const left = yield* panelAsked(container, 0);
      yield* Queue.offer(requests, item("3", "reveal", left));
      yield* settled(() => shownIn(container).panels[0]?.length === 2);
      yield* panelAsked(container, 0);
      yield* panelAsked(container, 1);
      expect(asked.slice(-2).map(({ tabs }) => tabs.map(({ props }) => props))).toStrictEqual([
        [{ id: "3" }, { id: "1" }],
        [{ id: "2" }],
      ]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("skips a handler whose value is no id and answers with the others", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, listen } = yield* showWith(
        picking("acme/todo/box", false, undefined, true),
      );
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      yield* panelAsked(container, 0);
      expect(entriesIn(container)).toStrictEqual([]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("shows the menu again once the listener has ended", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, listen } = yield* showWith(picking("acme/todo/box"));
      const fiber = yield* listening(listen, "acme/todo/box");
      yield* panelAsked(container, 0);
      yield* Fiber.interrupt(fiber);
      plusOf(container, 0).click();
      yield* settled(() => entriesIn(container).length > 0);
      expect(entriesIn(container)).toStrictEqual(menuRows);
      expect(asked).toHaveLength(1);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "follows the hook as the plugins change, so that an id it no longer names gets no request",
    () =>
      Effect.gen(function* () {
        asked.length = 0;
        const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
        const { container, plugins, listen } = yield* showWith(() => Stream.fromQueue(lists));
        yield* Queue.offer(lists, hooked(naming("acme/todo/box"), plugins));
        yield* listening(listen, "acme/todo/box");
        plusOf(container, 0).click();
        yield* settled(() => asked.length > 0);
        expect(entriesIn(container)).toStrictEqual([]);
        yield* Queue.offer(lists, hooked(naming(null), plugins));
        yield* idle;
        plusOf(container, 0).click();
        yield* settled(() => entriesIn(container).length > 0);
        expect(entriesIn(container)).toStrictEqual(menuRows);
        expect(asked).toHaveLength(1);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("gives every request, in order, to a listener that is busy with the first", () =>
    Effect.gen(function* () {
      const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      const seen: Array<string> = [];
      const gate = yield* Deferred.make<void>();
      yield* Stream.runForEach(listen("acme/todo/box"), (request) =>
        Effect.andThen(
          Deferred.await(gate),
          Effect.sync(() => void seen.push(request.panel)),
        ),
      ).pipe(Effect.forkScoped);
      yield* idle;
      plusOf(container, 1).click();
      plusOf(container, 0).click();
      yield* Deferred.succeed(gate, undefined);
      yield* settled(() => seen.length === 2);
      expect(seen).toHaveLength(2);
      expect(new Set(seen).size).toBe(2);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a click on the + of a Panel over a plugin that gives its handlers as a Stream", () => {
  const streaming = (hooks: UiPlugin.Handlers) => (plugins: ReadonlyArray<Plugin>) =>
    Stream.make(hooked(hooks, plugins));

  it.effect("uses the handlers the Stream gave last, with no menu in between", () =>
    Effect.gen(function* () {
      const reached: Array<string> = [];
      const given = yield* SubscriptionRef.make(naming("acme/todo/box"));
      const { container, listen } = yield* showWith(streaming(SubscriptionRef.changes(given)));
      for (const id of ["acme/todo/box", "acme/todo/other"]) {
        yield* Stream.runForEach(listen(id), () => Effect.sync(() => void reached.push(id))).pipe(
          Effect.forkScoped,
        );
      }
      yield* idle;
      plusOf(container, 0).click();
      yield* settled(() => reached.length > 0);
      expect(reached).toStrictEqual(["acme/todo/box"]);
      yield* SubscriptionRef.set(given, naming("acme/todo/other"));
      yield* idle;
      plusOf(container, 0).click();
      yield* settled(() => reached.length > 1);
      expect(reached).toStrictEqual(["acme/todo/box", "acme/todo/other"]);
      expect(entriesIn(container)).toStrictEqual([]);
      yield* SubscriptionRef.set(given, naming(null));
      yield* idle;
      plusOf(container, 0).click();
      yield* settled(() => entriesIn(container).length > 0);
      expect(entriesIn(container)).toStrictEqual(menuRows);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps the id it had while the plugins change, so that no click gets the menu", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const given = yield* SubscriptionRef.make(naming("acme/todo/box"));
      const lists = yield* Queue.unbounded<ReadonlyArray<Plugin>>();
      const { container, plugins, listen } = yield* showWith(() => Stream.fromQueue(lists));
      const hooks = SubscriptionRef.changes(given);
      yield* Queue.offer(lists, hooked(hooks, plugins));
      yield* listening(listen, "acme/todo/box");
      yield* idle;
      yield* Queue.offer(lists, hooked(hooks, plugins));
      plusOf(container, 0).click();
      yield* settled(() => asked.length > 0);
      expect(entriesIn(container)).toStrictEqual([]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a request to open that names a Panel", () => {
  it.effect("puts the tab in that Panel, though another Panel was in use", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const left = yield* panelAsked(container, 0);
      yield* Queue.offer(requests, item("3", "reveal", left));
      yield* settled(() => shownIn(container).panels[0]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("opens in the Panel of the Space the id names, and shows that Space", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const right = yield* panelAsked(container, 1);
      yield* Queue.offer(requests, item("9", "space"));
      yield* settled(() => shownIn(container).spaces.join() === "Space 1,Space 2 *");
      yield* Queue.offer(requests, item("3", "tab", right));
      yield* settled(() => shownIn(container).spaces[0] === "Space 1 *");
      yield* settled(() => shownIn(container).panels[1]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([1, 2]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "puts the tab in the Panel in use, not in a Panel of another Space, when its Panel is closed after its request",
    () =>
      Effect.gen(function* () {
        asked.length = 0;
        const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
        yield* twoPanels(requests, container);
        yield* listening(listen, "acme/todo/box");
        const right = yield* panelAsked(container, 1);
        container
          .querySelectorAll<HTMLElement>(
            ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
          )[1]
          ?.querySelector<HTMLElement>('[aria-label="Close Panel"]')
          ?.click();
        yield* settled(() => shownIn(container).panels.length === 1);
        yield* Queue.offer(requests, item("3", "space"));
        yield* settled(() => shownIn(container).spaces.length === 2);
        yield* idle;
        yield* Queue.offer(requests, item("4", "tab", right));
        yield* settled(() => shownIn(container).panels.flat().length === 2);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1", "Space 2 *"]);
        expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2]);
        container.querySelectorAll<HTMLElement>(".pico-space-title")[0]?.click();
        yield* settled(() => shownIn(container).spaces[0]?.endsWith("*") === true);
        expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([1]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

const leaf = (id: string) => ({ type: "leaf", data: { views: [], id }, size: 50 });
const restoredWith = (first: string, second: string) =>
  JSON.stringify({
    current: "space-1",
    spaces: [
      {
        id: "space-1",
        title: "Space 1",
        dock: {
          grid: {
            root: { type: "branch", data: [leaf(first), leaf(second)], size: 100 },
            width: 100,
            height: 100,
            orientation: "HORIZONTAL",
          },
          panels: {},
          activeGroup: first,
        },
        recent: [],
      },
    ],
  });

describe("a Panel id after the layout is restored", () => {
  it.effect.each([
    ["1", "2"],
    ["panel-3", "panel-4"],
  ] as const)(
    "never names the Panel made after a closed one, so that an old request opens in the Panel in use, for ids %s",
    ([first, second]) =>
      Effect.gen(function* () {
        asked.length = 0;
        yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
          store.set(layoutKey, restoredWith(first, second)),
        );
        const { container, requests, listen } = yield* showWith(picking("acme/todo/box"));
        yield* listening(listen, "acme/todo/box");
        yield* settled(() => shownIn(container).panels.length === 2);
        const old = yield* panelAsked(container, 1);
        container
          .querySelectorAll<HTMLElement>(
            ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
          )[1]
          ?.querySelector<HTMLElement>('[aria-label="Close Panel"]')
          ?.click();
        yield* settled(() => shownIn(container).panels.length === 1);
        yield* Queue.offer(requests, item("1", "tab"));
        yield* Queue.offer(requests, item("2", "beside"));
        yield* settled(() => shownIn(container).panels.length === 2);
        yield* idle;
        const fresh = yield* panelAsked(container, 1);
        expect(fresh).not.toBe(old);
        yield* Queue.offer(requests, item("3", "tab", yield* panelAsked(container, 0)));
        yield* settled(() => shownIn(container).panels[0]?.length === 2);
        const inUse = [
          ...container.querySelectorAll(
            ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
          ),
        ].findIndex((group) => group.classList.contains("dv-active-group"));
        expect(inUse).toBe(0);
        const before = shownIn(container).panels.map((panel) => panel.length);
        yield* Queue.offer(requests, item("4", "tab", old));
        yield* settled(() => shownIn(container).panels.flat().length === 4);
        const after = shownIn(container).panels.map((panel) => panel.length);
        expect(after.map((n, at) => n - (before[at] ?? 0))).toStrictEqual(
          before.map((_, at) => (at === inUse ? 1 : 0)),
        );
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("an opener of the + menu run for a Panel", () => {
  it.effect("opens its tab in that Panel, as choosing it in that Panel's menu does", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, openers, listen } = yield* showWith(
        picking("acme/todo/box", true),
      );
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const left = yield* panelAsked(container, 0);
      const [opener] = yield* openers;
      if (opener === undefined) return yield* Effect.die("nothing offered");
      expect([opener.plugin, opener.label]).toStrictEqual(["acme/todo", "New item"]);
      yield* opener.run(left);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("opens its tab in the Panel in use when the Panel it is run for is closed", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, openers, listen } = yield* showWith(
        picking("acme/todo/box", true),
      );
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const right = yield* panelAsked(container, 1);
      container
        .querySelectorAll<HTMLElement>(
          ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
        )[1]
        ?.querySelector<HTMLElement>('[aria-label="Close Panel"]')
        ?.click();
      yield* settled(() => shownIn(container).panels.length === 1);
      const [opener] = yield* openers;
      if (opener === undefined) return yield* Effect.die("nothing offered");
      yield* opener.run(right);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("finishes opening its tab when its caller is interrupted while it works", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const gate = yield* Deferred.make<void>();
      const { container, requests, openers, listen } = yield* showWith(
        picking("acme/todo/box", true, gate),
      );
      yield* twoPanels(requests, container);
      yield* listening(listen, "acme/todo/box");
      const left = yield* panelAsked(container, 0);
      const [opener] = yield* openers;
      if (opener === undefined) return yield* Effect.die("nothing offered");
      const caller = yield* Effect.forkScoped(opener.run(left));
      yield* idle;
      yield* Fiber.interrupt(caller);
      yield* Deferred.succeed(gate, undefined);
      yield* settled(() => shownIn(container).panels[0]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "shows the Space of its Panel when it starts, and a choice in the menu never moves the window",
    () =>
      Effect.gen(function* () {
        asked.length = 0;
        const gate = yield* Deferred.make<void>();
        const { container, requests, openers, listen } = yield* showWith(
          picking("acme/todo/box", true, gate),
        );
        yield* twoPanels(requests, container);
        yield* listening(listen, "acme/todo/box");
        const right = yield* panelAsked(container, 1);
        yield* Queue.offer(requests, item("9", "space"));
        yield* settled(() => shownIn(container).spaces.join() === "Space 1,Space 2 *");
        const [opener] = yield* openers;
        if (opener === undefined) return yield* Effect.die("nothing offered");
        yield* Effect.forkScoped(opener.run(right));
        yield* settled(() => shownIn(container).spaces[0] === "Space 1 *");
        yield* Deferred.succeed(gate, undefined);
        yield* settled(() => shownIn(container).panels[1]?.length === 2);
        expect(shownIn(container).spaces).toStrictEqual(["Space 1 *", "Space 2"]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("leaves the window in the Space it is in when a choice in the menu finishes late", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { container, requests } = yield* showWith(picking(null, true, gate));
      yield* twoPanels(requests, container);
      yield* idle;
      plusOf(container, 0).click();
      yield* settled(() => entriesIn(container).length > 0);
      pick(container, "New item");
      yield* Queue.offer(requests, item("9", "space"));
      yield* settled(() => shownIn(container).spaces.join() === "Space 1,Space 2 *");
      yield* Deferred.succeed(gate, undefined);
      yield* idle;
      expect(shownIn(container).spaces).toStrictEqual(["Space 1", "Space 2 *"]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

const closePanel = (container: HTMLElement, at: number) =>
  container
    .querySelectorAll<HTMLElement>(
      ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
    )
    [at]?.querySelector<HTMLElement>('[aria-label="Close Panel"]')
    ?.click();

describe("an opener that is slow, for a Panel", () => {
  for (const via of ["a choice in the menu", "a ready opener"] as const)
    for (const closing of ["the Panel", "its Space"] as const)
      it.effect(
        `puts its tab in the Space in use, without moving the window, when ${closing} is closed meanwhile, through ${via}`,
        () =>
          Effect.gen(function* () {
            asked.length = 0;
            const gate = yield* Deferred.make<void>();
            const { container, requests, openers, listen } = yield* showWith(
              picking(via === "a ready opener" ? "acme/todo/box" : null, true, gate),
            );
            yield* twoPanels(requests, container);
            yield* listening(listen, "acme/todo/box");
            if (via === "a ready opener") {
              const right = yield* panelAsked(container, 1);
              const [opener] = yield* openers;
              if (opener === undefined) return yield* Effect.die("nothing offered");
              yield* Effect.forkScoped(opener.run(right));
            } else {
              plusOf(container, 1).click();
              yield* settled(() => entriesIn(container).length > 0);
              pick(container, "New item");
            }
            yield* idle;
            if (closing === "the Panel") closePanel(container, 1);
            yield* Queue.offer(requests, item("8", "space"));
            yield* settled(() => shownIn(container).spaces.length === 2);
            if (closing === "its Space") {
              container.querySelector<HTMLElement>('[aria-label="Close Space 1"]')?.click();
              yield* settled(() => shownIn(container).spaces.length === 1);
            }
            yield* Deferred.succeed(gate, undefined);
            yield* settled(() => shownIn(container).panels.flat().length === 2);
            expect(shownIn(container)).toStrictEqual({
              spaces: closing === "the Panel" ? ["Space 1", "Space 2 *"] : ["Space 2 *"],
              panels: [["acme/todo/item", "acme/todo/item"]],
            });
          }).pipe(Effect.provide(deviceStore), Effect.scoped),
      );

  it.effect(
    "gives the opener the tabs of the Panel in use when the Panel it is run for is closed",
    () =>
      Effect.gen(function* () {
        asked.length = 0;
        const given: Array<ReadonlyArray<ShownTab>> = [];
        const { container, requests, openers, listen } = yield* showWith(
          picking("acme/todo/box", true, undefined, false, given),
        );
        yield* twoPanels(requests, container);
        yield* listening(listen, "acme/todo/box");
        const right = yield* panelAsked(container, 1);
        closePanel(container, 1);
        yield* settled(() => shownIn(container).panels.length === 1);
        const [opener] = yield* openers;
        if (opener === undefined) return yield* Effect.die("nothing offered");
        yield* opener.run(right);
        expect(given).toStrictEqual([[{ feature: "acme/todo/item", props: { id: "1" } }]]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
