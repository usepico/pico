// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { messageField, settled } from "@usepico/composer-ui/testing";

// Waits until the check holds and fails the test when it never does, where settled only gives up.
const holds = (check: () => boolean) =>
  Effect.andThen(
    settled(check),
    Effect.sync(() => {
      if (!check()) throw new Error(`still false: ${check.toString()}`);
    }),
  );

import {
  ConversationUi,
  RowList,
  rowAttributes,
  RowView,
  rowTypes,
  type Side,
  SideView,
} from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { InputId } from "@usepico/loop/api";
import { Daemon, type Draft, DraftMessageState, Drafts, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, reply, said, show } from "../test/conversation.ts";

const left = (type: string): Side => ({ type: ActionName.make(type), side: "left" });
const right = (type: string): Side => ({ type: ActionName.make(type), side: "right" });

// A strip that shows the session, the seq at the reading position and the user rows it was given.
const stripOf = (plugin: string, side: Side["side"] = "right", name = "strip") => {
  const type = `${plugin}/${name}`;
  const View = SideView(type);
  return UiPlugin.define(UiPlugin.api(plugin, { features: [View] }), {
    features: View.toLayer(
      Html.component({
        name: "Strip",
        props: View.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        view: (h) =>
          h.span
            .attr("data-strip", type)
            .attr("data-session", h.props.session)
            .attr("data-side", h.props.side)
            .attr("data-at", String(h.props.at))
            .attr(
              "data-users",
              h.props.rows.filter((row) => row.type === rowTypes.user).length.toString(),
            )
            .children(type),
      }),
    ),
    hooks: [
      ConversationUi.hooks.sides.on("extend", (all) => [
        ...all,
        { type: ActionName.make(type), side },
      ]),
    ],
  });
};

const arranging = (plugin: string, run: (all: ReadonlyArray<Side>) => ReadonlyArray<Side>) =>
  UiPlugin.define(UiPlugin.api(plugin, {}), {
    hooks: [ConversationUi.hooks.sides.on("extend", run)],
  });

const placeOf = (element: DomElement, side: string) =>
  [...element.querySelectorAll(`[data-sides] > [data-side="${side}"] > *`)].map(
    (strip) => strip.getAttribute("data-strip") ?? strip.tagName,
  );

const conversation = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  const first = said("one", 1_000);
  const second = said("two", 2_000);
  yield* daemon.commit([
    first,
    reply(1_500, [{ type: "text", text: "Hello" }]),
    second,
    reply(2_500, [{ type: "text", text: "Hi" }]),
  ]);
  return { daemon, first, second };
});

describe("the sides of a conversation", () => {
  it.effect(
    "watch the reading position only when an item is there, and give each view its side",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* conversation;
        const options: Array<MutationObserverInit | undefined> = [];
        const Real = globalThis.MutationObserver;
        globalThis.MutationObserver = class extends Real {
          override observe(target: Node, init?: MutationObserverInit) {
            options.push(init);
            super.observe(target, init);
          }
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.MutationObserver = Real;
          }),
        );
        const holdingWatched = () =>
          options.filter((init) => init?.attributeFilter?.[0] === "data-holding").length;
        const none = yield* show(daemon, s1, []);
        yield* settled(() => none.element.querySelectorAll("[data-seqs]").length >= 4);
        yield* settled(() => false);
        expect(holdingWatched()).toBe(0);
        const some = yield* show(daemon, s1, [stripOf("acme/a-ui", "left")]);
        yield* settled(() => some.element.querySelector("[data-strip]") !== null);
        expect(holdingWatched()).toBe(1);
        expect(some.element.querySelector("[data-strip]")?.getAttribute("data-side")).toBe("left");
      }).pipe(Effect.scoped),
  );

  it.effect("start empty, and show nothing but what plugins add", () =>
    Effect.gen(function* () {
      const { daemon } = yield* conversation;
      const seen: Array<ReadonlyArray<Side>> = [];
      const watcher = arranging("acme/watch-ui", (all) => {
        seen.push(all);
        return all;
      });
      const { element } = yield* show(daemon, s1, [watcher]);
      yield* settled(() => seen.length > 0 && element.querySelector("[data-sides]") !== null);
      expect(seen[0]).toStrictEqual([]);
      expect(placeOf(element, "left")).toStrictEqual([]);
      expect(placeOf(element, "right")).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "show each side's strips in list order, and move one when a handler changes its side",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* conversation;
        const [a, b, c] = [
          stripOf("acme/a-ui"),
          stripOf("acme/b-ui"),
          stripOf("acme/c-ui", "left"),
        ];
        const { element } = yield* show(daemon, s1, [a, b, c]);
        yield* settled(() => placeOf(element, "right").length === 2);
        expect(placeOf(element, "left")).toStrictEqual(["acme/c-ui/strip"]);
        expect(placeOf(element, "right")).toStrictEqual(["acme/a-ui/strip", "acme/b-ui/strip"]);

        const moved = yield* show(daemon, s1, [
          a,
          b,
          c,
          arranging("acme/zed-ui", () => [
            right("acme/c-ui/strip"),
            left("acme/b-ui/strip"),
            left("acme/a-ui/strip"),
          ]),
        ]);
        yield* settled(() => placeOf(moved.element, "left").length === 2);
        expect(placeOf(moved.element, "left")).toStrictEqual([
          "acme/b-ui/strip",
          "acme/a-ui/strip",
        ]);
        expect(placeOf(moved.element, "right")).toStrictEqual(["acme/c-ui/strip"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "give a strip the session, the rows left by the rows hook and the last row at the end of the conversation",
    () =>
      Effect.gen(function* () {
        const { daemon, first, second } = yield* conversation;
        const dropper = UiPlugin.define(UiPlugin.api("acme/drop-ui", {}), {
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) =>
              rows.filter((row) => !(row.type === rowTypes.user && row.seqs[0] === first.seq)),
            ),
          ],
        });
        const { element } = yield* show(daemon, s1, [stripOf("acme/a-ui"), dropper]);
        yield* settled(() => placeOf(element, "right").length === 1);
        yield* settled(
          () => element.querySelector("[data-strip]")?.getAttribute("data-users") === "1",
        );
        const strip = element.querySelector("[data-strip]");
        expect(strip?.getAttribute("data-users")).toBe("1");
        expect(strip?.getAttribute("data-session")).toBe(s1);
        const lastSeq = Number(
          [...element.querySelectorAll('[aria-label="Conversation"] > div > ol > li')]
            .at(-1)
            ?.getAttribute("data-seqs")
            ?.split(" ")[0],
        );
        expect(lastSeq).toBeGreaterThan(second.seq);
        expect(strip?.getAttribute("data-at")).toBe(String(lastSeq));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "come after the message field in the document, so that Tab from the conversation passes no strip",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* conversation;
        const { element } = yield* show(daemon, s1, [stripOf("acme/a-ui")]);
        yield* settled(() => placeOf(element, "right").length === 1);
        const section = element.querySelector("section") as DomElement;
        const children = [...section.children];
        const field = children.findIndex((child) =>
          child.contains(messageField(element) as DomElement),
        );
        expect(field).toBeGreaterThan(0);
        expect(children.at(-1)?.hasAttribute("data-sides")).toBe(true);
        expect(children.filter((child) => child.hasAttribute("data-sides"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "skip a handler that adds another plugin's item or an item twice, with a warning that names the plugin, and keep the rest",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const { daemon } = yield* conversation;
        const thief = arranging("acme/thief-ui", (all) => [...all, right("acme/other-ui/strip")]);
        const twice = arranging("acme/twice-ui", (all) => [
          ...all,
          right("acme/twice-ui/strip"),
          left("acme/twice-ui/strip"),
        ]);
        const crash = UiPlugin.define(UiPlugin.api("acme/crash-ui", {}), {
          hooks: [
            ConversationUi.hooks.sides.on("extend", () => {
              throw new Error("the handler crashed");
            }),
          ],
        });
        const { element } = yield* show(daemon, s1, [stripOf("acme/a-ui"), thief, twice, crash]);
        yield* settled(() => placeOf(element, "right").length === 1);
        yield* settled(() => warnings.some((line) => line.includes("acme/crash-ui")));
        expect(placeOf(element, "right")).toStrictEqual(["acme/a-ui/strip"]);
        expect(
          warnings.some(
            (line) => line.includes("acme/thief-ui") && line.includes("acme/other-ui/strip"),
          ),
        ).toBe(true);
        expect(
          warnings.some((line) => line.includes("acme/twice-ui") && line.includes("twice")),
        ).toBe(true);
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect(
    "leave a strip that renders an empty span as an empty span, and take no strip for a type no plugin draws",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* conversation;
        const ghost = arranging("acme/ghost-ui", (all) => [...all, right("acme/ghost-ui/strip")]);
        const { element } = yield* show(daemon, s1, [ghost, stripOf("acme/a-ui")]);
        yield* settled(() => element.querySelector("[data-strip]") !== null);
        expect(placeOf(element, "right")).toStrictEqual(["acme/a-ui/strip", "SPAN"]);
        expect(
          element.querySelector('[data-side="right"] > span:not([data-strip])')?.textContent,
        ).toBe("");
      }).pipe(Effect.scoped),
  );
});

const demo = Schema.decodeSync(Workspace)({
  id: "01KDVDNA006WS0A7AS7VS1W0W1",
  name: "demo",
  projects: ["/tmp/demo"],
  archived: false,
});

const sending = (draft: Draft): Draft => ({
  ...draft,
  text: "",
  messages: [
    {
      id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
      text: draft.text,
      images: [],
      state: DraftMessageState.Sending(),
    },
  ],
});

describe("the page of a session that has only a draft", () => {
  it.effect(
    "has no places for the sides while it asks what to do, while the first message is on its way, though the session already holds entries",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const workspaces = yield* SubscriptionRef.make([demo]);
        const daemon = Daemon.of({
          ...double.daemon,
          subscribe: ((action: { readonly name: string }) =>
            action.name === "pico/workspaces/watch"
              ? SubscriptionRef.changes(workspaces)
              : Stream.never) as never,
        });
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        yield* drafts.chose({ provider: "acme", model: "fable" });
        yield* drafts.begin(s1, demo.id);
        yield* double.commit([said("hello", 1_000), reply(1_500, [{ type: "text", text: "Hi" }])]);
        const { element } = yield* show(
          { ...double, daemon },
          s1,
          [stripOf("acme/a-ui")],
          [],
          Layer.succeedContext(context),
        );
        const page = () => element.querySelector("section")?.getAttribute("data-page");
        yield* holds(() => page() === "new");
        yield* settled(() => false);
        expect(element.querySelector("[data-sides]")).toBeNull();
        yield* drafts.update(s1, sending);
        yield* holds(() => page() === "starting");
        yield* settled(() => false);
        expect(element.querySelector("[data-sides]")).toBeNull();
      }).pipe(Effect.scoped),
  );
});

// The view of the conversation as the browser would lay it out, which happy-dom cannot: the view starts at
// 100, each row starts at the given top, and the view is scrolled to scrollTop, which is 0 at the end.
const laidOut = (element: DomElement, tops: ReadonlyArray<number>, scrollTop: number) => {
  const scroller = element.querySelector('[aria-label="Conversation"]') as unknown as HTMLElement;
  scroller.getBoundingClientRect = () => ({ top: 100, height: 400 }) as DOMRect;
  scroller.scrollTop = scrollTop;
  const rows = [...element.querySelectorAll('[aria-label="Conversation"] [data-seqs]')].filter(
    (row) => row.parentElement?.closest("[data-seqs]") == null,
  );
  rows.forEach((row, index) => {
    (row as unknown as HTMLElement).getBoundingClientRect = () =>
      ({ top: tops[index] ?? 0, height: 40 }) as DOMRect;
  });
  scroller.dispatchEvent(new Event("scroll"));
  return {
    scroller,
    seqs: rows.map((row) => Number(row.getAttribute("data-seqs")?.split(" ")[0])),
  };
};

const readingOf = (element: DomElement) =>
  Number(element.querySelector("[data-strip]")?.getAttribute("data-at"));

// A plugin that draws the rows as plain elements that keep rowAttributes, as the README allows.
const plainList = UiPlugin.define(UiPlugin.api("acme/plain-ui", {}), {
  features: RowList.toLayer(
    Html.component({
      name: "Plain",
      props: RowList.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.section.children(
          h.props.rows.map((row) =>
            h.article
              .key(row.key)
              .attrs(rowAttributes(row))
              .children(
                RowView(row.type).render(h, {
                  key: row.key,
                  props: { session: h.props.session, row },
                  fallback: () => h.p("row"),
                }),
                h.span.attr("data-seqs", "9999").children("inside"),
              ),
          ),
        ),
    }),
  ),
});

// A plugin that adds a last row with no seq, which the Row schema allows.
const seqless = UiPlugin.define(UiPlugin.api("acme/seqless-ui", {}), {
  hooks: [
    ConversationUi.hooks.rows.on("extend", (rows) => [
      ...rows,
      {
        key: "tail",
        type: ActionName.make("acme/seqless-ui/tail"),
        seqs: [],
        data: { text: "no seq" },
      },
    ]),
  ],
});

describe("the reading position a strip gets as at", () => {
  const four = fourWith([]);

  function fourWith(others: ReadonlyArray<UiPlugin.Defined>) {
    return Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([
        said("one", 1_000),
        reply(1_500, [{ type: "text", text: "Hello" }]),
        said("two", 2_000),
        reply(2_500, [{ type: "text", text: "Hi" }]),
      ]);
      const shown = yield* show(daemon, s1, [stripOf("acme/a-ui"), ...others]);
      yield* settled(() => shown.element.querySelectorAll("[data-seqs]").length >= 4);
      yield* settled(() => shown.element.querySelector("[data-strip]") !== null);
      return { daemon, ...shown };
    });
  }

  it.effect("is the newest row whose top is at or above 24 px below the top of the view", () =>
    Effect.gen(function* () {
      const { element } = yield* four;
      const { seqs } = laidOut(element, [-300, -100, 124, 400], -500);
      yield* holds(() => readingOf(element) === seqs[2]);
      laidOut(element, [-300, -100, 125, 400], -500);
      yield* holds(() => readingOf(element) === seqs[1]);
      laidOut(element, [500, 600, 700, 800], -500);
      yield* holds(() => readingOf(element) === seqs[0]);
    }).pipe(Effect.scoped),
  );

  it.effect("is the last row within 80 px of the end, and no longer past it", () =>
    Effect.gen(function* () {
      const { element } = yield* four;
      const tops = [-300, -100, 124, 400];
      const { seqs } = laidOut(element, tops, -80);
      yield* holds(() => readingOf(element) === seqs[3]);
      laidOut(element, tops, -81);
      yield* holds(() => readingOf(element) === seqs[2]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is the row a jump landed on while the conversation holds it, and then follows the scroll again",
    () =>
      Effect.gen(function* () {
        const { element, arrive } = yield* four;
        const { scroller, seqs } = laidOut(element, [-300, -100, 124, 400], 0);
        yield* holds(() => readingOf(element) === seqs[3]);
        yield* arrive({ seq: seqs[0], align: "start" });
        yield* holds(() => readingOf(element) === seqs[0]);
        scroller.dispatchEvent(new Event("wheel"));
        // The jump scrolled the view away from the end, so the position follows the tops again.
        yield* holds(() => readingOf(element) === seqs[2]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the rows by their data-seqs when a plugin draws the list itself, and leaves out the rows inside a row",
    () =>
      Effect.gen(function* () {
        const { element } = yield* fourWith([plainList]);
        yield* settled(
          () => element.querySelectorAll('[aria-label="Conversation"] ol').length === 0,
        );
        const { seqs } = laidOut(element, [-300, -100, 124, 400], -500);
        expect(seqs).toHaveLength(4);
        yield* holds(() => readingOf(element) === seqs[2]);
        laidOut(element, [-300, -100, 125, 400], -500);
        yield* holds(() => readingOf(element) === seqs[1]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "skips a row without a seq for the nearest row before it that has one, also as the last row",
    () =>
      Effect.gen(function* () {
        const { element } = yield* fourWith([seqless]);
        yield* holds(() => element.querySelectorAll("[data-seqs]").length === 5);
        const { seqs } = laidOut(element, [-300, -100, 124, 400, 500], 0);
        expect(seqs[4]).toBe(0);
        yield* holds(() => readingOf(element) === seqs[3]);
        laidOut(element, [-300, -100, 124, 400, 500], -500);
        yield* holds(() => readingOf(element) === seqs[2]);
      }).pipe(Effect.scoped),
  );
});
