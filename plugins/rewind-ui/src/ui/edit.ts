import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { icon, Lines, pagerOf } from "@usepico/ui/client";
import { EditItem } from "../api.ts";
import { begin, BeginEdit } from "./begin.ts";
import styles from "./edit.module.css";

const Message = UiSchema.TaggedEnum({ Pressed: {} });

// Whether a message sent from the place of the message is on its way: the place takes no edit until it arrives.
class Sending extends Query.StreamService<Sending>()("pico/rewind-ui/Sending", {
  args: { session: SessionId, seq: Seq },
  success: Schema.Boolean,
  error: Schema.Never,
}) {}

const sending = Sending.toLayer(
  Lines.useSync(
    (lines) =>
      ({ session, seq }) =>
        lines.of(session).pipe(
          Stream.map((line) => pagerOf(line, seq)?.sending === true),
          Stream.changes,
          Stream.catch(() => Stream.empty),
        ),
  ),
);

const View = Html.component({
  name: "RewindEdit",
  props: EditItem.props,
  model: Schema.Struct({}),
  message: Message,
  queries: {
    sending: { query: Sending, args: ({ props }) => ({ session: props.session, seq: props.seq }) },
  },
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.run(BeginEdit.make({ session: $.props.session, input: $.props.seq })),
  },
  view: (h) =>
    AsyncResult.getOrElse(h.queries.sending, () => false)
      ? h.span
      : h.button
          .class(styles.button)
          .attrs({
            type: "button",
            "data-testid": "rewind-ui/edit",
            "data-turns": "1",
            "data-opens-editor": "",
            "data-keeps-place": "row",
            "data-heir": `edit:${h.props.seq}`,
          })
          .on("click", Message.Pressed())
          .children(icon(h, "pencil", styles.icon), "Edit"),
});

export const editItem = EditItem.toLayer(View).pipe(Layer.provide([begin, sending]));
