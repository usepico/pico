// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import type { Element as DomElement } from "happy-dom";
import { messageField, pressEnter, settled, typeInto } from "@usepico/composer-ui/testing";
import {
  ConversationUi,
  conversationAt,
  RowList,
  rowAttributes,
  RowView,
} from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { InputId } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";
import { Drafts, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { daemonDouble, entry, idle, reply, said, show, view } from "../test/conversation.ts";

const stood = new Map<HTMLElement, number>();

// A scroller that holds the rows standAt places and moves them as scrollTo would.
const scrollerOf = (element: DomElement) => {
  stood.clear();
  const scroller = element.querySelector('[aria-label="Conversation"]') as unknown as HTMLElement;
  const scrolled: Array<{ top: number; behavior: string }> = [];
  scroller.getBoundingClientRect = () => ({ top: 100, height: 400 }) as DOMRect;
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => scrollTop });
  scroller.scrollTo = ((options: { top: number; behavior: string }) => {
    const top = options.top - scrollTop;
    scrollTop = options.top;
    scrolled.push({ top, behavior: options.behavior });
    for (const [row, at] of stood) standAt(row, at - top);
  }) as never;
  return { scroller, scrolled };
};

const rowOf = (element: DomElement, seq: number) =>
  element.querySelector(`[data-seqs~="${seq}"]`) as unknown as HTMLElement | null;

const standAt = (row: HTMLElement, top: number) => {
  stood.set(row, top);
  row.getBoundingClientRect = () => ({ top, height: 40 }) as DOMRect;
};

describe("a conversation that is given a place", () => {
  it.effect(
    "scrolls the row of that seq to the middle of the view and marks it for 2.2 s, and does so again when the same place comes again",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const daemon = yield* daemonDouble;
        const first = said("one");
        const target = said("two");
        yield* daemon.commit([first, target, said("three")]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 1_000);

        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length > 0);
        expect(scrolled).toStrictEqual([{ top: 720, behavior: "instant" }]);
        expect(row.hasAttribute("data-arrived")).toBe(true);
        expect(rowOf(element, first.seq)?.hasAttribute("data-arrived")).toBe(false);
        vi.advanceTimersByTime(2_199);
        expect(row.hasAttribute("data-arrived")).toBe(true);
        vi.advanceTimersByTime(1);
        expect(row.hasAttribute("data-arrived")).toBe(false);

        standAt(row, 1_500);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length > 1);
        expect(scrolled[1]).toStrictEqual({ top: 1_220, behavior: "instant" });
        expect(row.hasAttribute("data-arrived")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with align start puts the row 8 px below the top of the view and keeps it there, and names the held row on the scroller until the person scrolls",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scroller, scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        expect(scroller.hasAttribute("data-holding")).toBe(false);
        standAt(row, 1_000);
        yield* arrive({ seq: target.seq, align: "start" });
        yield* settled(() => scrolled.length === 1);
        expect(scrolled[0]).toStrictEqual({ top: 892, behavior: "instant" });
        expect(scroller.getAttribute("data-holding")).toBe(String(target.seq));

        standAt(row, 400);
        yield* daemon.commit([said("below")]);
        yield* settled(() => scrolled.length === 2);
        expect(scrolled[1]).toStrictEqual({ top: 292, behavior: "instant" });

        scroller.dispatchEvent(new Event("wheel"));
        expect(scroller.hasAttribute("data-holding")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a row that is not drawn yet and goes to it once it is, from the same place",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = said("one");
        yield* daemon.commit([first]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, first.seq) !== null);
        const { scrolled } = scrollerOf(element);
        const later = said("later");
        yield* arrive({ seq: later.seq });
        yield* settled(() => false);
        expect(scrolled).toStrictEqual([]);

        yield* daemon.commit([later]);
        yield* settled(() => rowOf(element, later.seq) !== null);
        const row = rowOf(element, later.seq) as HTMLElement;
        standAt(row, 900);
        yield* settled(() => scrolled.length > 0 || row.hasAttribute("data-arrived"));
        expect(row.hasAttribute("data-arrived")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the row in the middle while rows above or below it are drawn, until the person scrolls",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scroller, scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 300);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length === 1);

        standAt(row, 420);
        yield* daemon.commit([said("below")]);
        yield* settled(() => scrolled.length === 2);
        expect(scrolled[1]).toStrictEqual({ top: 140, behavior: "instant" });

        scroller.dispatchEvent(new Event("wheel"));
        standAt(row, 600);
        yield* daemon.commit([said("further below")]);
        yield* settled(() => false);
        expect(scrolled.length).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives up a seq whose row another plugin dropped at once, as the rows were made from its entries, and goes nowhere when a row for it shows after",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const one = said("one");
        const two = said("two");
        yield* daemon.commit([one, two]);
        const dropper = UiPlugin.define(UiPlugin.api("acme/dropper-ui", {}), {
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) =>
              rows.filter((row) => !row.seqs.includes(two.seq as never)),
            ),
          ],
        });
        const { element, arrive, load } = yield* show(daemon, s1, [dropper]);
        yield* settled(() => rowOf(element, one.seq) !== null);
        expect(rowOf(element, two.seq)).toBeNull();
        expect(element.querySelector("[data-through]")?.getAttribute("data-through")).toBe(
          String(two.seq),
        );
        const { scrolled } = scrollerOf(element);
        yield* arrive({ seq: two.seq });
        yield* settled(() => false);
        yield* load([]);
        yield* settled(() => rowOf(element, two.seq) !== null);
        const row = rowOf(element, two.seq) as HTMLElement;
        standAt(row, 900);
        yield* settled(() => false);
        expect(scrolled).toStrictEqual([]);
        expect(element.querySelector("[data-arrived]")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("gives up a place whose row does not come within 10 seconds", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
      const daemon = yield* daemonDouble;
      const first = said("one");
      yield* daemon.commit([first]);
      const { element, arrive } = yield* show(daemon, s1);
      yield* settled(() => rowOf(element, first.seq) !== null);
      const { scrolled } = scrollerOf(element);
      const later = said("later");
      yield* arrive({ seq: later.seq });
      yield* settled(() => false);
      vi.advanceTimersByTime(10_000);
      yield* daemon.commit([later]);
      yield* settled(() => rowOf(element, later.seq) !== null);
      standAt(rowOf(element, later.seq) as HTMLElement, 900);
      yield* settled(() => false);
      expect(scrolled).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("ignores a place that holds no seq", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const one = said("one");
      yield* daemon.commit([one, entry(s1, "run-start", {}, null, 3_000)]);
      const { element, arrive } = yield* show(daemon, s1);
      yield* settled(() => rowOf(element, one.seq) !== null);
      const { scrolled } = scrollerOf(element);
      yield* arrive({ line: 3 });
      yield* arrive("last");
      yield* settled(() => false);
      expect(scrolled).toStrictEqual([]);
      expect(element.querySelector("[data-arrived]")).toBeNull();
      standAt(rowOf(element, one.seq) as HTMLElement, 900);
      yield* arrive({ seq: one.seq });
      yield* settled(() => scrolled.length > 0);
      expect(scrolled.length).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "goes to the row of a reply's own text and not to the steps row that lists its seq too",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const answer = reply(1_000, [
          { type: "thinking", text: "Weighing it" },
          { type: "call", id: "call1", name: "bash", input: { command: "ls" } },
          { type: "text", text: "Here is the list." },
        ]);
        yield* daemon.commit([said("list them"), answer]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => element.querySelectorAll(`[data-seqs~="${answer.seq}"]`).length === 2);
        const { scrolled } = scrollerOf(element);
        for (const row of element.querySelectorAll(`[data-seqs~="${answer.seq}"]`))
          standAt(row as unknown as HTMLElement, 1_000);
        yield* arrive({ seq: answer.seq });
        yield* settled(() => scrolled.length > 0);
        const marked = element.querySelectorAll("[data-arrived]");
        expect(marked.length).toBe(1);
        expect(marked[0]?.getAttribute("data-type")).toBe("pico/conversation-ui/assistant");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the hold while the person types in a field, and ends it at a scrolling key outside one",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 300);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length === 1);

        const field = messageField(element) as unknown as HTMLElement;
        for (const key of ["a", "ArrowDown", " ", "End"])
          field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        standAt(row, 420);
        yield* daemon.commit([said("below")]);
        yield* settled(() => scrolled.length === 2);

        const scroller = element.querySelector(
          '[aria-label="Conversation"]',
        ) as unknown as HTMLElement;
        scroller.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
        standAt(row, 600);
        yield* daemon.commit([said("further below")]);
        yield* settled(() => false);
        expect(scrolled.length).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect("marks one row at a time, and a second mark lasts 2.2 s from its own start", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
      const daemon = yield* daemonDouble;
      const first = said("one");
      const second = said("two");
      yield* daemon.commit([first, second]);
      const { element, arrive } = yield* show(daemon, s1);
      yield* settled(() => rowOf(element, second.seq) !== null);
      const { scrolled } = scrollerOf(element);
      standAt(rowOf(element, first.seq) as HTMLElement, 900);
      standAt(rowOf(element, second.seq) as HTMLElement, 1_500);
      yield* arrive({ seq: first.seq });
      yield* settled(() => scrolled.length === 1);
      vi.advanceTimersByTime(1_200);
      yield* arrive({ seq: second.seq });
      yield* settled(() => scrolled.length === 2);
      expect(element.querySelectorAll("[data-arrived]").length).toBe(1);
      vi.advanceTimersByTime(1_200);
      expect(rowOf(element, second.seq)?.hasAttribute("data-arrived")).toBe(true);
      vi.advanceTimersByTime(1_000);
      expect(element.querySelector("[data-arrived]")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the hold when the person sends a message from the conversation's field, and not when a message comes from elsewhere",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled, scroller } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 300);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length === 1);

        standAt(row, 420);
        yield* daemon.commit([said("from another window")]);
        yield* settled(() => scrolled.length === 2);

        const field = messageField(element) as NonNullable<ReturnType<typeof messageField>>;
        field.dispatchEvent(new Event("pointerdown", { bubbles: true }) as never);
        typeInto(field, "and now?");
        yield* idle;
        expect(scroller.hasAttribute("data-gliding")).toBe(false);
        standAt(row, 520);
        yield* daemon.commit([said("typing does not end it")]);
        yield* settled(() => scrolled.length === 3);
        pressEnter(field, {});
        yield* settled(() => scroller.hasAttribute("data-gliding"));
        expect(scroller.hasAttribute("data-holding")).toBe(false);
        scroller.dispatchEvent(new Event("wheel") as never);
        expect(scroller.hasAttribute("data-gliding")).toBe(false);
        const landed = scrolled.length;
        standAt(row, 600);
        yield* daemon.commit([said("and now?"), said("later still")]);
        yield* settled(() => false);
        expect(scrolled.length).toBe(landed);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes the view to the end for a message that appears after a press in the conversation, and not after the person scrolled or a new place came since",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const store = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(store, Drafts);
        const { element, arrive } = yield* show(daemon, s1, [], [], Layer.succeedContext(store));
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled, scroller } = scrollerOf(element);
        standAt(rowOf(element, target.seq) as HTMLElement, 300);
        let count = 0;
        const appear = () =>
          drafts.update(s1, (draft) => ({
            ...draft,
            messages: [
              ...draft.messages,
              {
                id: InputId.make(`01MB6R0000000000000000000${count++}`),
                text: "hello",
                images: [],
                state: { _tag: "Sending" },
              },
            ],
          }));
        const press = () =>
          Effect.sync(() =>
            rowOf(element, target.seq)?.dispatchEvent(new Event("pointerdown", { bubbles: true })),
          );
        const wheel = () => Effect.sync(() => scroller.dispatchEvent(new Event("wheel") as never));
        const key = () =>
          Effect.sync(() =>
            (rowOf(element, target.seq) as HTMLElement).dispatchEvent(
              new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }),
            ),
          );
        const placed = (n: number) =>
          Effect.gen(function* () {
            yield* arrive({ seq: target.seq });
            yield* settled(() => scrolled.length >= n);
          });
        const glides = () => scroller.hasAttribute("data-gliding");

        yield* placed(1);
        yield* press();
        yield* wheel();
        yield* appear();
        yield* idle;
        expect(glides()).toBe(false);

        yield* placed(2);
        yield* press();
        yield* arrive({ seq: target.seq });
        yield* idle;
        yield* appear();
        yield* idle;
        expect(glides()).toBe(false);

        yield* placed(3);
        yield* press();
        yield* key();
        yield* appear();
        yield* idle;
        expect(glides()).toBe(false);

        yield* placed(4);
        yield* press();
        yield* appear();
        yield* settled(glides);
        expect(glides()).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts the end as seen only once the place has landed: not while it waits, and when the end is in view after it lands",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = said("one", 1_000);
        yield* daemon.commit([first, reply(2_000, [{ type: "text", text: "Done." }])]);
        yield* daemon.commit([entry(s1, "run-end", { _tag: "Done" }, null, 3_000)]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* view(element);
        yield* settled(() => rowOf(element, first.seq) !== null);
        yield* arrive({ seq: first.seq + 1_000 });
        yield* idle;
        expect(element.querySelector("[data-arriving]")).not.toBeNull();
        yield* daemon.unread([{ session: s1, mark: "unread", readThrough: 1 }]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);

        yield* arrive({ seq: first.seq });
        yield* idle;
        expect(element.querySelector("[data-arriving]")).toBeNull();
        expect(rowOf(element, first.seq)?.hasAttribute("data-arrived")).toBe(true);
        expect(daemon.reads.length).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not count the end as seen after a place landed away from it, until the person scrolls to it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = said("one", 1_000);
        yield* daemon.commit([first, reply(2_000, [{ type: "text", text: "Done." }])]);
        yield* daemon.commit([entry(s1, "run-end", { _tag: "Done" }, null, 3_000)]);
        const { element, arrive } = yield* show(daemon, s1);
        const sight = yield* view(element);
        yield* settled(() => rowOf(element, first.seq) !== null);
        yield* sight.scrollTo(false);
        yield* daemon.unread([{ session: s1, mark: "unread", readThrough: 1 }]);
        yield* arrive({ seq: first.seq });
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* sight.scrollTo(true);
        expect(daemon.reads.length).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends a waiting place at a press on the scroller itself and not at a press on its rows, and ends a hold at a press anywhere in it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = said("one");
        yield* daemon.commit([first]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, first.seq) !== null);
        const { scroller, scrolled } = scrollerOf(element);
        const row = rowOf(element, first.seq) as HTMLElement;

        const later = said("later");
        yield* arrive({ seq: later.seq });
        yield* idle;
        row.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        yield* daemon.commit([later]);
        yield* settled(() => rowOf(element, later.seq) !== null);
        const target = rowOf(element, later.seq) as HTMLElement;
        standAt(target, 900);
        yield* settled(() => scrolled.length === 1);

        row.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        standAt(target, 1_000);
        yield* daemon.commit([said("below")]);
        yield* settled(() => false);
        expect(scrolled.length).toBe(1);

        const wanted = said("wanted");
        yield* arrive({ seq: wanted.seq });
        yield* idle;
        scroller.dispatchEvent(new Event("pointerdown"));
        yield* daemon.commit([wanted]);
        yield* settled(() => rowOf(element, wanted.seq) !== null);
        standAt(rowOf(element, wanted.seq) as HTMLElement, 900);
        yield* settled(() => false);
        expect(scrolled.length).toBe(1);
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("moves the view when the column that replaces Loading changes size", () =>
    Effect.gen(function* () {
      const watchers: Array<{ readonly observed: Set<Element>; readonly run: () => void }> = [];
      class SizeDouble {
        readonly observed = new Set<Element>();
        readonly run: () => void;
        constructor(run: () => void) {
          this.run = run;
          watchers.push(this);
        }
        observe(element: Element) {
          this.observed.add(element);
        }
        unobserve(element: Element) {
          this.observed.delete(element);
        }
        disconnect() {
          this.observed.clear();
        }
      }
      vi.stubGlobal("ResizeObserver", SizeDouble);
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
      const daemon = yield* daemonDouble;
      const target = said("one");
      yield* daemon.commit([target]);
      const { element, arrive } = yield* show(daemon, s1);
      yield* settled(() => rowOf(element, target.seq) !== null);
      const { scroller, scrolled } = scrollerOf(element);
      const row = rowOf(element, target.seq) as HTMLElement;
      standAt(row, 300);
      yield* arrive({ seq: target.seq });
      yield* settled(() => scrolled.length === 1);

      standAt(row, 420);
      const column = scroller.firstElementChild as Element;
      for (const watcher of watchers) if (watcher.observed.has(column)) watcher.run();
      expect(scrolled.length).toBe(2);
    }).pipe(Effect.scoped),
  );

  describe("with a RowList that another plugin draws", () => {
    const listOf = (attributes: boolean) => {
      const Lines = RowList;
      return UiPlugin.define(UiPlugin.api("acme/lines-ui", {}), {
        features: Lines.toLayer(
          Html.component({
            name: "Lines",
            props: Lines.props,
            model: Schema.Struct({}),
            message: Schema.Never,
          }).make({
            init: () => ({}),
            update: ($) => $.model,
            view: (h) =>
              h.div.children(
                h.props.rows.map((row) => {
                  const key = `${row.type} ${row.key}`;
                  return h.div
                    .key(key)
                    .attrs(attributes ? rowAttributes(row) : {})
                    .children(
                      RowView(row.type).render(h, {
                        key,
                        props: { session: h.props.session, row },
                        fallback: () => h.p("row"),
                      }),
                    );
                }),
              ),
          }),
        ),
      });
    };

    it.effect("scrolls to the row and marks it when the list puts rowAttributes on it", () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([said("zero"), target]);
        const { element, arrive } = yield* show(daemon, s1, [listOf(true)]);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled } = scrollerOf(element);
        standAt(rowOf(element, target.seq) as HTMLElement, 900);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length === 1);
        expect(rowOf(element, target.seq)?.hasAttribute("data-arrived")).toBe(true);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "opens at the usual place at once when the list leaves the attributes out, with the end counted as seen",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          const first = said("one", 1_000);
          yield* daemon.commit([first, reply(2_000, [{ type: "text", text: "Done." }])]);
          yield* daemon.commit([entry(s1, "run-end", { _tag: "Done" }, null, 3_000)]);
          const { element, arrive } = yield* show(daemon, s1, [listOf(false)]);
          yield* view(element);
          yield* settled(() => element.querySelector("[data-through]") !== null);
          expect(rowOf(element, first.seq)).toBeNull();
          yield* arrive({ seq: first.seq });
          yield* idle;
          expect(element.querySelector("[data-arriving]")).toBeNull();
          expect(element.querySelector("[data-arrived]")).toBeNull();
          yield* daemon.unread([{ session: s1, mark: "unread", readThrough: 1 }]);
          yield* idle;
          expect(daemon.reads.length).toBe(1);
        }).pipe(Effect.scoped),
    );
  });
});

describe("conversationAt", () => {
  it("names the seq alone by default, and adds align only when asked", () => {
    expect(conversationAt({ session: s1, seq: Seq.make(7) }).at).toStrictEqual({ seq: 7 });
    expect(conversationAt({ session: s1, seq: Seq.make(7), align: "start" }).at).toStrictEqual({
      seq: 7,
      align: "start",
    });
  });
});
