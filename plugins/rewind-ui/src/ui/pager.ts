import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Conversation } from "@usepico/conversation-ui/api";
import { icon, Layout, Lines, type Pager, pagerOf, View } from "@usepico/ui/client";
import { PagerItem } from "../api.ts";
import styles from "./pager.module.css";

class PagerOf extends Query.StreamService<PagerOf>()("pico/rewind-ui/PagerOf", {
  args: { session: SessionId, seq: Seq },
  success: Schema.NullOr(
    Schema.Struct({
      place: Schema.NullOr(Seq),
      at: Schema.Int,
      of: Schema.Int,
      draft: Schema.Boolean,
      previous: Schema.NullOr(View),
      next: Schema.NullOr(View),
      marks: Schema.Struct({
        previous: Schema.optionalKey(Schema.Literals(["running", "unsent"])),
        next: Schema.optionalKey(Schema.Literals(["running", "unsent"])),
      }),
    }),
  ),
  error: Schema.Never,
}) {}

const pagers = PagerOf.toLayer(
  Lines.useSync(
    (lines) =>
      ({ session, seq }) =>
        lines.of(session).pipe(
          Stream.map((line): Pager | null => pagerOf(line, seq) ?? null),
          Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
          Stream.catch(() => Stream.empty),
        ),
  ),
);

class Turn extends Command.Service<Turn>()("pico/rewind-ui/Turn", {
  args: {
    session: SessionId,
    view: View,
    place: Schema.NullOr(Seq),
    side: Schema.Literals(["previous", "next"]),
  },
}) {}

const turn = Turn.toLayer(
  Lines.useSync(
    (lines) =>
      ({ session, view, place, side }) =>
        // An edit takes the focus itself, in its field.
        view._tag === "Edit"
          ? lines.turn(session, view)
          : lines.turn(session, view, { _tag: "Arrow", place, side }),
  ),
);

const Message = UiSchema.TaggedEnum({
  Pressed: { view: View, place: Schema.NullOr(Seq), side: Schema.Literals(["previous", "next"]) },
  Turned: {},
  Opened: {},
});

const words = { running: "running", unsent: "not sent" } as const;

const Pager_ = Html.component({
  name: "RewindPager",
  props: PagerItem.props,
  model: Schema.Struct({}),
  message: Message,
  queries: {
    pager: {
      query: PagerOf,
      args: ({ props }) => ({ session: props.session, seq: props.seq }),
    },
  },
}).make({
  init: () => ({}),
  update: {
    Pressed: ($, { view, place, side }) =>
      $.run(
        Turn.make({ session: $.props.session, view, place, side }).pipe(
          Command.map(() => (view._tag === "Edit" ? Message.Opened() : Message.Turned())),
        ),
      ),
    Turned: ($) => $.model,
    // The edit is on screen, so this only gives the focus to its field.
    Opened: ($) =>
      $.run(Layout.open(Conversation, { session: $.props.session }, { where: "replace" })),
  },
  view: (h) => {
    const pager = Option.getOrNull(AsyncResult.value(h.queries.pager));
    if (pager === null) return h.span;
    const arrow = (side: "previous" | "next") => {
      const view = pager[side];
      const mark = pager.marks[side];
      const name = `${side === "previous" ? "Previous" : "Next"} version${mark === undefined ? "" : `, ${words[mark]}`}`;
      return h.button
        .class(styles.arrow)
        .attrs({
          type: "button",
          "aria-label": name,
          "aria-disabled": view === null ? "true" : undefined,
          "data-mark": mark,
          "data-turns": side === "previous" ? "-1" : "1",
          "data-heir": `arrow:${pager.place ?? "first"}:${side}`,
          "data-turns-text": "",
          "data-keeps-place": "",
          "data-testid": `rewind-ui/${side === "previous" ? "previous" : "next"}`,
        })
        .on(
          "click",
          view === null ? Message.Turned() : Message.Pressed({ view, place: pager.place, side }),
        )
        .children(
          icon(h, side === "previous" ? "chevron-left" : "chevron-right", styles.icon),
          mark !== undefined && h.i.class(styles.mark).attr("data-mark", mark),
        );
    };
    return h.div
      .class(styles.pager)
      .attrs({
        role: "group",
        "aria-label": "Versions of this message",
        "data-testid": "rewind-ui/pager",
      })
      .children(
        arrow("previous"),
        h.span
          .class(styles.position)
          .attrs({ "aria-hidden": "true", "data-testid": "rewind-ui/position" })
          .children(`${pager.at}/${pager.of}`),
        h.span
          .class(styles.hidden)
          .attrs({ role: "status", "data-testid": "rewind-ui/announcement" })
          .children(`Version ${pager.at} of ${pager.of}${pager.draft ? ", not sent" : ""}`),
        arrow("next"),
      );
  },
});

export const pagerItem = PagerItem.toLayer(Pager_).pipe(Layer.provide([pagers, turn]));
