// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { NewTab, type NewTabRequest, type PanelId } from "@usepico/ui/client";
import type { OpenRequest, Plugin } from "@usepico/ui-page/front-end";
import { deviceStore, entriesIn, settled, showWith, shownIn } from "../../../../test/spaces.ts";

const asked: Array<NewTabRequest> = [];

// The first plugin of the list with a picker named acme/todo/box, which the hook names as given.
const picking =
  (named: string | null, offered = true, opening = false) =>
  (plugins: ReadonlyArray<Plugin>) =>
    Stream.make(
      plugins.map((plugin, at) =>
        at === 0 && plugin._tag === "Loaded"
          ? {
              ...plugin,
              hooks: [NewTab.on("final", () => named)],
              openers: opening
                ? Stream.make([
                    {
                      label: "New item",
                      open: () => Effect.succeed({ feature: "acme/todo/item", props: { id: "7" } }),
                    },
                  ])
                : Stream.empty,
              pickers: offered
                ? [
                    {
                      plugin: "acme/todo",
                      id: "acme/todo/box",
                      open: (request: NewTabRequest) => Effect.sync(() => void asked.push(request)),
                    },
                  ]
                : [],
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

const twoPanels = (requests: Queue.Enqueue<OpenRequest>, container: HTMLElement) =>
  Effect.gen(function* () {
    yield* Queue.offer(requests, item("1", "tab"));
    yield* Queue.offer(requests, item("2", "beside"));
    yield* settled(() => shownIn(container).panels.length === 2);
    yield* idle;
  });

describe("a click on the + of a Panel", () => {
  it.effect(
    "shows the menu while no hook names a picker, or one that no loaded plugin offers",
    () =>
      Effect.gen(function* () {
        for (const lists of [
          picking(null),
          picking("acme/todo/box", false),
          picking("acme/none/box"),
        ]) {
          asked.length = 0;
          const { container, close } = yield* showWith(lists);
          yield* idle;
          plusOf(container, 0).click();
          yield* settled(() => entriesIn(container).length > 0);
          expect(entriesIn(container)).toStrictEqual(["acme/todo/list", "acme/greet/hello"]);
          expect(asked).toStrictEqual([]);
          yield* close;
        }
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("asks the picker once for the Panel clicked, with no menu and no tab", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      plusOf(container, 1).click();
      yield* settled(() => asked.length > 0);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.at).toStrictEqual({ left: 0, top: 0, width: 0, height: 0 });
      expect(entriesIn(container)).toStrictEqual([]);
      expect(shownIn(container).panels).toStrictEqual([["acme/todo/item"], ["acme/todo/item"]]);
      plusOf(container, 0).click();
      yield* settled(() => asked.length > 1);
      expect(asked[0]?.panel).not.toBe(asked[1]?.panel);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("a request to open that names a Panel", () => {
  it.effect("puts the tab in that Panel, though another Panel was in use", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      plusOf(container, 0).click();
      yield* settled(() => asked.length > 0);
      const left = asked[0]?.panel;
      if (left === undefined) return yield* Effect.die("no request");
      yield* Queue.offer(requests, item("3", "reveal", left));
      yield* settled(() => shownIn(container).panels[0]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("opens in the Panel of the Space the id names, and shows that Space", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      plusOf(container, 1).click();
      yield* settled(() => asked.length > 0);
      const right = asked[0]?.panel;
      if (right === undefined) return yield* Effect.die("no request");
      yield* Queue.offer(requests, item("9", "space"));
      yield* settled(() => shownIn(container).spaces.join() === "Space 1,Space 2 *");
      yield* Queue.offer(requests, item("3", "tab", right));
      yield* settled(() => shownIn(container).spaces[0] === "Space 1 *");
      yield* settled(() => shownIn(container).panels[1]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([1, 2]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("puts the tab in the Panel in use when its Panel is gone", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests } = yield* showWith(picking("acme/todo/box"));
      yield* twoPanels(requests, container);
      plusOf(container, 1).click();
      yield* settled(() => asked.length > 0);
      const right = asked[0]?.panel ?? "";
      const gone = right.replace(/\d+$/u, "99") as PanelId;
      yield* Queue.offer(requests, item("3", "tab", gone));
      yield* settled(() => shownIn(container).panels.flat().length === 3);
      expect(
        shownIn(container)
          .panels.map((panel) => panel.length)
          .reduce((a, b) => a + b),
      ).toBe(3);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});

describe("an opener of the + menu run for a Panel", () => {
  it.effect("opens its tab in that Panel, as choosing it in that Panel's menu does", () =>
    Effect.gen(function* () {
      asked.length = 0;
      const { container, requests, openers } = yield* showWith(
        picking("acme/todo/box", true, true),
      );
      yield* twoPanels(requests, container);
      plusOf(container, 0).click();
      yield* settled(() => asked.length > 0);
      const left = asked[0]?.panel;
      const [opener] = yield* openers;
      if (left === undefined || opener === undefined) return yield* Effect.die("nothing offered");
      expect([opener.plugin, opener.label]).toStrictEqual(["acme/todo", "New item"]);
      yield* opener.run(left);
      yield* settled(() => shownIn(container).panels[0]?.length === 2);
      expect(shownIn(container).panels.map((panel) => panel.length)).toStrictEqual([2, 1]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
