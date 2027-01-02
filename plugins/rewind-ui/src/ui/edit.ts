import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as UiAtom from "effect/ui/UiAtom";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Seq, SessionId } from "@usepico/transcript/api";
import { icon, lineAtom, pagerOf } from "@usepico/ui/client";
import { EditItem } from "../api.ts";
import { begin, BeginEdit } from "./begin.ts";
import styles from "./edit.module.css";

const Message = UiSchema.TaggedEnum({ Pressed: {} });

// Whether a message sent from the place of the message is on its way: the place takes no edit until it arrives.
const Sending = UiAtom.family(
  Atom.family((key: string) =>
    Atom.make((get) => {
      const [session, seq] = key.split("|");
      const line = get(lineAtom(SessionId.make(session ?? "")));
      return line === undefined ? false : pagerOf(line, Seq.make(Number(seq)))?.sending === true;
    }),
  ),
  { name: "Sending" },
);

const View = Html.component({
  name: "RewindEdit",
  props: EditItem.props,
  model: Schema.Struct({}),
  message: Message,
  reads: {
    sending: { provider: Sending, select: (_model, { session, seq }) => `${session}|${seq}` },
  },
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.run(BeginEdit.make({ session: $.props.session, input: $.props.seq })),
  },
  view: (h) =>
    h.reads.sending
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

export const editItem = EditItem.toLayer(View).pipe(Layer.provide(begin));
