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
class Pin extends Feature.Service<Pin>()("acme/notes/pin", { props: Schema.Struct({}) }) {}

type Loaded = Extract<Plugin, { readonly _tag: "Loaded" }>;

const plugin = (
  name: string,
  titles: ReadonlyArray<UiPlugin.Title>,
  more: Partial<Loaded> = {},
  marks: ReadonlyArray<UiPlugin.Mark> = [],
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
  marks: marks as unknown as Loaded["marks"],
  hooks: [],
  stylesheet: "",
  commands: [],
  pickers: [],
  presets: [],
  bar: [],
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
  const marked: Record<string, Array<UiPlugin.Unsaved | null>> = {};
  const titles = yield* makeTabTitles(
    (id, title) => {
      (shown[id] ??= []).push(title);
    },
    (id, mark) => {
      (marked[id] ??= []).push(mark);
    },
  );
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
  return { titles, shown, marked, running, notes, say, show, list };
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
    "of a loaded plugin reads the window's services, in its titles and in its marks",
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
                UiPlugin.title(List, () =>
                  Stream.unwrap(
                    Drafts.useSync((drafts) =>
                      Stream.map(drafts.all, (all) => `${all.length} drafts`),
                    ),
                  ),
                ),
              ],
              marks: [
                UiPlugin.mark(List, () =>
                  Stream.unwrap(
                    Drafts.useSync((drafts) =>
                      Stream.map(drafts.all, (all) => (all.length === 0 ? "unsaved" : null)),
                    ),
                  ),
                ),
              ],
            }),
          },
        });
        const source = listing(importBundle);
        source.set([{ plugin: "acme/todo", text: textA }]);
        const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
        const { shown, marked, show, list } = yield* tabs;
        const loadedPlugins = yield* until(loaded("acme/todo", sha256Of(textA)));
        yield* list(...loadedPlugins);
        yield* show("tab-1", { feature: "acme/todo/list", props: {} });
        expect(shown).toStrictEqual({ "tab-1": ["0 drafts"] });
        expect(marked).toStrictEqual({ "tab-1": ["unsaved"] });
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("the mark of a tab", () => {
  const running = new Map<number, Queue.Enqueue<UiPlugin.Unsaved | null>>();
  const dots = UiPlugin.mark(Note, ({ id }) =>
    Stream.callback<UiPlugin.Unsaved | null>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => running.set(id, queue)),
        () => Effect.sync(() => running.delete(id)),
      ),
    ),
  );
  const mark = (id: number, value: UiPlugin.Unsaved | null) =>
    Effect.andThen(
      Effect.sync(() => {
        const queue = running.get(id);
        if (queue !== undefined) Queue.offerUnsafe(queue, value);
      }),
      settle,
    );
  const pinned = UiPlugin.mark(Pin, () => Stream.make("unsaved"));
  const owner = (more: Partial<Loaded> = {}, marks = [dots, pinned]) =>
    plugin("acme/notes", [], more, marks);

  it.effect(
    "is the newest of the stream its plugin makes from the decoded props of each tab, and null for a tab whose plugin gives none or whose props it cannot decode",
    () =>
      Effect.gen(function* () {
        running.clear();
        const { shown, marked, show, list } = yield* tabs;
        yield* list(owner());
        yield* show("tab-1", note("1"));
        yield* show("tab-2", note("2"));
        yield* show("tab-3", note({ not: "a number" }));
        yield* show("tab-4", board);
        yield* show("tab-5", { feature: "acme/notes/pin", props: {} });
        expect(marked).toStrictEqual({ "tab-3": [null], "tab-4": [null], "tab-5": ["unsaved"] });
        yield* mark(1, "unsaved");
        yield* mark(2, "unsaved");
        yield* mark(1, null);
        expect(marked["tab-1"]).toStrictEqual(["unsaved", null]);
        expect(marked["tab-2"]).toStrictEqual(["unsaved"]);
        expect(shown["tab-1"]).toStrictEqual(["acme/notes/note"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays when its stream ends, goes with a failure of its stream or of its plugin, and stops with its tab",
    () =>
      Effect.gen(function* () {
        running.clear();
        const { titles, marked, show, list } = yield* tabs;
        const ending = UiPlugin.mark(Note, () => Stream.make("unsaved"));
        yield* list(owner({}, [ending]));
        yield* show("tab-1", note("1"));
        expect(marked["tab-1"]).toStrictEqual(["unsaved"]);

        const failing = UiPlugin.mark(Note, () =>
          Stream.concat(Stream.make("unsaved"), Stream.fail("no")),
        );
        yield* list(owner({ id: "b" }, [failing]));
        expect(marked["tab-1"]).toStrictEqual(["unsaved", "unsaved", null]);

        yield* list(owner({ id: "c" }));
        yield* mark(1, "unsaved");
        expect(marked["tab-1"]?.at(-1)).toBe("unsaved");
        yield* list();
        expect(marked["tab-1"]?.at(-1)).toBeNull();
        expect(running.size).toBe(0);

        yield* list(owner({ id: "d" }));
        expect(running.size).toBe(1);
        yield* mark(1, "unsaved");
        expect(marked["tab-1"]?.at(-1)).toBe("unsaved");
        titles.keepOnly(() => false);
        yield* settle;
        expect(running.size).toBe(0);
        expect(marked["tab-1"]?.at(-1)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts as none on a tab id that shows another Feature or other props, and stays none until the new stream speaks",
    () =>
      Effect.gen(function* () {
        running.clear();
        const { marked, show, list } = yield* tabs;
        yield* list(owner());
        yield* show("tab-1", note("1"));
        yield* mark(1, "unsaved");
        yield* show("tab-1", board);
        expect(marked["tab-1"]).toStrictEqual(["unsaved", null, null]);
        yield* show("tab-1", note("1"));
        yield* mark(1, "unsaved");
        yield* show("tab-1", note("2"));
        expect(marked["tab-1"]?.at(-1)).toBeNull();
        expect(marked["tab-1"]?.filter((each) => each !== null)).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("runs while the layer of its plugin is held, and not once it has left", () =>
    Effect.gen(function* () {
      running.clear();
      const { marked, show, list } = yield* tabs;
      let holders = 0;
      const hold = Effect.acquireRelease(
        Effect.sync(() => {
          holders += 1;
          return true;
        }),
        () => Effect.sync(() => void (holders -= 1)),
      );
      yield* list(owner({ hold }));
      yield* show("tab-1", note("1"));
      expect(holders).toBe(1);
      yield* list(owner({ id: "b", hold: Effect.succeed(false) }));
      yield* mark(1, "unsaved");
      expect(holders).toBe(0);
      expect(marked["tab-1"]).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});
