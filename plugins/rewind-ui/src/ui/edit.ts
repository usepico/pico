import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { icon } from "@usepico/ui/client";
import { EditItem } from "../api.ts";
import { begin, BeginEdit } from "./begin.ts";
import styles from "./edit.module.css";

const Message = UiSchema.TaggedEnum({ Pressed: {} });

const View = Html.component({
  name: "RewindEdit",
  props: EditItem.props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => $.run(BeginEdit.make({ session: $.props.session, input: $.props.seq })),
  },
  view: (h) =>
    h.button
      .class(styles.button)
      .attrs({
        type: "button",
        "data-testid": "rewind-ui/edit",
        "data-turns": "1",
        "data-keeps-place": "row",
        "data-heir": `edit:${h.props.seq}`,
      })
      .on("click", Message.Pressed())
      .children(icon(h, "pencil", styles.icon), "Edit"),
});

export const editItem = EditItem.toLayer(View).pipe(Layer.provide(begin));
