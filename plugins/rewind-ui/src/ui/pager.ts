import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiAtom from "effect/ui/UiAtom";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { icon, lineAtom, Lines, type Pager, pagerOf, steady, View } from "@usepico/ui/client";
import { PagerItem } from "../api.ts";
import styles from "./pager.module.css";

const steadily = steady<Pager | null>();

// The pager of the message at seq in the line this window shows, read from the line in the task that turned it.
const PagerAt = UiAtom.family(
  Atom.family((key: string) =>
    Atom.make((get) => {
      const [session, seq] = key.split("|");
      const line = get(lineAtom(SessionId.make(session ?? "")));
      return steadily(
        key,
        line === undefined ? null : (pagerOf(line, Seq.make(Number(seq))) ?? null),
      );
    }),
  ),
  { name: "PagerAt" },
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
});

const words = { running: "running", unsent: "not sent" } as const;

const Pager_ = Html.component({
  name: "RewindPager",
  props: PagerItem.props,
  model: Schema.Struct({}),
  message: Message,
  reads: {
    pager: {
      provider: PagerAt,
      select: (_model, { session, seq }) => `${session}|${seq}`,
    },
  },
}).make({
  init: () => ({}),
  update: {
    Pressed: ($, { view, place, side }) =>
      $.run(
        Turn.make({ session: $.props.session, view, place, side }).pipe(
          Command.map(() => Message.Turned()),
        ),
      ),
    Turned: ($) => $.model,
  },
  view: (h) => {
    const { pager } = h.reads;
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
          "data-opens-editor": view?._tag === "Edit" ? "" : undefined,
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
        arrow("next"),
      );
  },
});

export const pagerItem = PagerItem.toLayer(Pager_).pipe(Layer.provide(turn));
