// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { settled } from "@usepico/composer-ui/testing";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { DraftMessageState, Drafts, startEdit, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, entry, reply, said, show } from "../test/conversation.ts";

const type = "acme/edit-ui/edit";

const View = FooterView(type);
const edit = UiPlugin.define(UiPlugin.api("acme/edit-ui", { features: [View] }), {
  features: View.toLayer(
    Html.component({
      name: "Edit",
      props: View.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.span
          .attr("data-item", "edit")
          .attr("data-last", String(h.props.last))
          .children(`${h.props.seq} ${h.props.at} ${h.props.text}`),
    }),
  ),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(type), under: "message" },
    ]),
  ],
});

const rows = (element: DomElement) => [
  ...element.querySelectorAll('[aria-label="Conversation"] > div > ol > li'),
];

const entries = () => [
  said("A", 1000),
  reply(2000, [{ type: "text", text: "a" }]),
  entry(
    s1,
    "input",
    { from: "acme/worker", text: "report", notice: true, start: 1 },
    "01KDVDNAZ9GMVY4WD7SY5WWN01",
    3000,
  ),
  said("B", 4000),
  reply(5000, [{ type: "text", text: "b" }]),
];

describe("the footer under a message of the user", () => {
  it.effect(
    "shows the items that say under message under each message of the user, with its seq, time and text, and under no notice or reply",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const all = entries();
        yield* daemon.commit(all);
        const { element } = yield* show(daemon, s1, [edit]);
        yield* settled(() => element.querySelectorAll("[data-item]").length === 2);
        const under = rows(element).flatMap((row) => {
          const item = row.querySelector('[data-footer="message"] [data-item]');
          return item === null
            ? []
            : [[row.getAttribute("data-type"), item.textContent, item.getAttribute("data-last")]];
        });
        expect(under).toStrictEqual([
          ["pico/conversation-ui/user", `${all[0]?.seq} 1000 A`, "false"],
          ["pico/conversation-ui/user", `${all[3]?.seq} 4000 B`, "false"],
        ]);
        expect(element.querySelectorAll("[data-item]")).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("takes no room under a message when no plugin has an item for it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(entries());
      const { element } = yield* show(daemon, s1);
      yield* settled(
        () => element.querySelectorAll('[data-type="pico/conversation-ui/user"]').length === 2,
      );
      yield* settled(() => false);
      expect(element.querySelectorAll('[data-footer="message"]')).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

describe("the dimmed rows of an edit", () => {
  const open = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const all = entries();
    yield* daemon.commit(all);
    const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
    const { element } = yield* show(daemon, s1, [], [], Layer.succeed(Drafts, drafts));
    yield* settled(() => rows(element).length === 5);
    const dimmed = () =>
      rows(element).flatMap((row, at) => (row.hasAttribute("data-dimmed") ? [at] : []));
    return { all, drafts, dimmed };
  });

  it.effect(
    "dims the edited message and every row after it, and dims nothing again once the edit is over",
    () =>
      Effect.gen(function* () {
        const { all, drafts, dimmed } = yield* open;
        expect(dimmed()).toStrictEqual([]);
        yield* drafts.update(s1, (draft) =>
          startEdit(draft, { input: all[3]?.seq as never, text: "B", images: [] }),
        );
        yield* settled(() => dimmed().length > 0);
        expect(dimmed()).toStrictEqual([3, 4]);
        yield* drafts.update(s1, ({ edit: _gone, ...draft }) => draft);
        yield* settled(() => dimmed().length === 0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the rows dimmed from the lowest message that a message being sent takes back, and dims nothing for one that failed",
    () =>
      Effect.gen(function* () {
        const { all, drafts, dimmed } = yield* open;
        const message = (n: number, at: number, state: DraftMessageState) => ({
          id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5WV00${n}`),
          text: "B2",
          images: [],
          replaces: all[at]?.seq as never,
          state,
        });
        const both = (state: DraftMessageState) => [message(1, 3, state), message(2, 0, state)];
        yield* drafts.update(s1, (draft) => ({
          ...draft,
          messages: both(DraftMessageState.Sending()),
        }));
        yield* settled(() => dimmed().length > 0);
        expect(dimmed()).toStrictEqual([0, 1, 2, 3, 4]);
        yield* drafts.update(s1, (draft) => ({
          ...draft,
          messages: both(DraftMessageState.Failed({ reason: "x" })),
        }));
        yield* settled(() => dimmed().length === 0);
        expect(dimmed()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
