import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Feature from "effect/ui/Feature";
import { Drafts, UiPlugin } from "@usepico/ui/client";
import type { Plugin } from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { makeTabTitles, nameOf } from "@usepico/ui-page/titles";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  sha256Of,
  textA,
} from "../test/plugins.ts";

class Note extends Feature.Service<Note>()("acme/notes/note", {
  props: Schema.Struct({ id: Schema.FiniteFromString }),
}) {}
class Board extends Feature.Service<Board>()("acme/board/board", { props: Schema.Struct({}) }) {}

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

const plugin = (
  name: string,
  titles: ReadonlyArray<UiPlugin.Title>,
  more: Partial<Loaded> = {},
): Loaded => ({
  _tag: "Loaded",
  plugin: name,
  id: "a",
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: titles as unknown as Loaded["titles"],
  hooks: [],
  stylesheet: "",
  hold: Effect.succeed(true),
  ...more,
});

const note = (id: unknown) => ({ feature: "acme/notes/note", props: { id } });
const board = { feature: "acme/board/board", props: {} };
const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));

// The titles of tabs, each as every title it was shown with, and the notes of acme/notes whose title is
// followed, by their id, which say titles.
const tabs = Effect.gen(function* () {
  const shown: Record<string, Array<string>> = {};
  const running = new Map<number, Queue.Enqueue<string>>();
  const titles = yield* makeTabTitles((id, title) => {
    (shown[id] ??= []).push(title);
  });
  const notes = UiPlugin.title(Note, ({ id }) =>
    Stream.callback<string>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => running.set(id, queue)),
        () => Effect.sync(() => running.delete(id)),
      ),
    ),
  );
  const say = (id: number, title: string) =>
    Effect.andThen(
      Effect.sync(() => {
        const queue = running.get(id);
        if (queue !== undefined) Queue.offerUnsafe(queue, title);
      }),
      settle,
    );
  const show = (
    id: string,
    tab: { readonly feature: string; readonly props: unknown },
    saved?: string,
  ) =>
    Effect.andThen(
      Effect.sync(() => titles.show(id, tab, saved)),
      settle,
    );
  const list = (...plugins: ReadonlyArray<Plugin>) =>
    Effect.andThen(
      Effect.sync(() => titles.showPlugins(plugins)),
      settle,
    );
  return { titles, shown, running, notes, say, show, list };
});

describe("the title of a tab", () => {
  it.effect(
    "is the newest of the stream its plugin makes from its decoded props, until it shows something else, closes or its plugin leaves, and stays when that is all",
    () =>
      Effect.gen(function* () {
        const { titles, shown, running, notes, say, show, list } = yield* tabs;
        let holders = 0;
        const hold = Effect.acquireRelease(
          Effect.sync(() => {
            holders += 1;
            return true;
          }),
          () => Effect.sync(() => void (holders -= 1)),
        );
        yield* list(plugin("acme/notes", [notes], { hold }));
        yield* show("tab-1", note("1"));
        yield* show("tab-2", note("2"));
        expect(shown).toStrictEqual({});
        yield* say(1, "Milk");
        yield* say(1, "Milk and bread");
        yield* say(2, "Rent");
        expect(shown).toStrictEqual({ "tab-1": ["Milk", "Milk and bread"], "tab-2": ["Rent"] });

        yield* show("tab-1", note("3"));
        yield* say(1, "Eggs");
        yield* say(3, "Trains");
        expect(shown["tab-1"]).toStrictEqual(["Milk", "Milk and bread", "Trains"]);
        expect([...running.keys()]).toStrictEqual([2, 3]);
        titles.keepOnly((id) => id === "tab-1");
        yield* settle;
        expect([...running.keys()]).toStrictEqual([3]);
        expect(holders).toBe(1);

        yield* list();
        expect([running.size, holders]).toStrictEqual([0, 0]);
        yield* list(plugin("acme/notes", [notes], { hold }));
        yield* say(3, "Trains to Rome");
        expect(shown["tab-1"]?.slice(-2)).toStrictEqual(["Trains", "Trains to Rome"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the name of the Feature when its plugin gives none, a blank one, one for props it cannot decode, or a stream that fails or ends before it gave one, while a later failure leaves the last, and no other tab hears of it",
    () =>
      Effect.gen(function* () {
        const { shown, notes, say, show, list } = yield* tabs;
        const dying = UiPlugin.title(Board, () => {
          throw new Error("no board");
        });
        yield* list(plugin("acme/notes", [notes]), plugin("acme/board", [dying]));
        yield* show("tab-1", note("1"));
        yield* say(1, "Milk");
        yield* show("tab-2", note({ not: "a number" }));
        yield* show("tab-3", board);
        yield* show("tab-4", { feature: "acme/gone/list", props: {} });
        const [name, boardName] = ["acme/notes/note", "acme/board/board"];
        expect(shown).toStrictEqual({
          "tab-1": ["Milk"],
          "tab-2": [name],
          "tab-3": [boardName],
          "tab-4": ["acme/gone/list"],
        });
        yield* say(1, "  ");
        expect(shown["tab-1"]).toStrictEqual(["Milk", name]);

        const only = (of: Stream.Stream<string, string>) =>
          Effect.gen(function* () {
            shown["tab-3"] = [];
            yield* list();
            yield* list(plugin("acme/board", [UiPlugin.title(Board, () => of)]));
            return shown["tab-3"];
          });
        expect(yield* only(Stream.empty)).toStrictEqual([boardName]);
        expect(yield* only(Stream.fail("no"))).toStrictEqual([boardName]);
        expect(yield* only(Stream.concat(Stream.make("Plan"), Stream.fail("no")))).toStrictEqual([
          "Plan",
        ]);
        shown["tab-3"] = [];
        yield* list(plugin("acme/board", [], { id: "b" }));
        expect(shown["tab-3"]).toStrictEqual([boardName]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "comes from the plugin that owns the Feature alone, and a string names the Feature in the menus too",
    () =>
      Effect.gen(function* () {
        const { shown, notes, show, list } = yield* tabs;
        const thief = plugin("acme/thief", [UiPlugin.title(Board, "Stolen")]);
        const owner = plugin("acme/board", [UiPlugin.title(Board, "Board")]);
        yield* list(thief);
        yield* show("tab-1", board);
        yield* list(thief, owner);
        expect(shown["tab-1"]).toStrictEqual(["acme/board/board", "Board"]);
        expect(nameOf([thief], "acme/board/board")).toBe("acme/board/board");
        expect(nameOf([thief, owner], "acme/board/board")).toBe("Board");
        expect(
          nameOf([plugin("acme/board", [UiPlugin.title(Board, " ")])], "acme/board/board"),
        ).toBe("acme/board/board");
        expect(nameOf([plugin("acme/notes", [notes])], "acme/notes/note")).toBe("acme/notes/note");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names the Feature in the menus by its menu name whatever its stream says, and is that name on a tab whose stream gives nothing or fails",
    () =>
      Effect.gen(function* () {
        const { shown, show, list } = yield* tabs;
        const named = (tab: () => Stream.Stream<string, string>) =>
          plugin("acme/board", [UiPlugin.title(Board, { menu: "Boards", tab })]);
        const marked = named(() => Stream.make("● Boards"));
        expect(nameOf([marked], "acme/board/board")).toBe("Boards");
        expect(nameOf([named(() => Stream.never)], "acme/board/board")).toBe("Boards");
        expect(
          nameOf(
            [plugin("acme/board", [UiPlugin.title(Board, { menu: " ", tab: () => Stream.never })])],
            "acme/board/board",
          ),
        ).toBe("acme/board/board");
        yield* list(marked);
        yield* show("tab-1", board);
        expect(shown["tab-1"]).toStrictEqual(["● Boards"]);
        for (const [tab, silent] of [
          ["tab-2", Stream.empty],
          ["tab-3", Stream.fail("no")],
        ] as const) {
          yield* list(named(() => silent));
          yield* show(tab, board);
          expect(shown[tab]).toStrictEqual(["Boards"]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Loading… once its plugin took a while to load or to give one, unless the tab has one from the last window",
    () =>
      Effect.gen(function* () {
        const { shown, notes, say, show, list } = yield* tabs;
        yield* show("early", note("1"));
        yield* show("saved", note("2"), "Rent");
        yield* TestClock.adjust("1 second");
        yield* list(plugin("acme/notes", [notes]));
        yield* show("late", note("3"));
        yield* show("quick", note("4"));
        yield* TestClock.adjust("50 millis");
        yield* say(4, "Milk");
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(new Set(shown["early"])).toStrictEqual(new Set(["Loading…"]));
        expect(shown).toMatchObject({ late: ["Loading…"], quick: ["Milk"] });
        expect(shown["saved"]).toBeUndefined();
        yield* list();
        expect(shown["saved"]).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "of a loaded plugin reads the window's services",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* startServer(home, serverDir, []);
        class List extends Feature.Service<List>()("acme/todo/list", {
          props: Schema.Struct({}),
        }) {}
        const { importBundle } = bundles([], {
          [textA]: {
            default: UiPlugin.define(UiPlugin.api("acme/todo", { features: [List] }), {
              features: Layer.empty as unknown as Layer.Layer<List>,
              titles: [
                UiPlugin.title(List, {
                  menu: "Todos",
                  tab: () =>
                    Stream.unwrap(
                      Drafts.useSync((drafts) =>
                        Stream.map(drafts.all, (all) => `${all.length} drafts`),
                      ),
                    ),
                }),
              ],
            }),
          },
        });
        const source = listing(importBundle);
        source.set([{ plugin: "acme/todo", text: textA }]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const { shown, show, list } = yield* tabs;
        const loadedPlugins = yield* until(loaded("acme/todo", sha256Of(textA)));
        yield* list(...loadedPlugins);
        yield* show("tab-1", { feature: "acme/todo/list", props: {} });
        expect(shown).toStrictEqual({ "tab-1": ["0 drafts"] });
        expect(nameOf(loadedPlugins, "acme/todo/list")).toBe("Todos");
      }).pipe(Effect.scoped),
    30_000,
  );
});
