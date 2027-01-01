import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Conversation } from "@usepico/conversation-ui/api";
import { icon, Layout } from "@usepico/ui/client";
import { EditItem } from "../api.ts";
import { begin, BeginEdit } from "./begin.ts";
import styles from "./edit.module.css";

const Message = UiSchema.TaggedEnum({ Pressed: {}, Begun: {} });

const View = Html.component({
  name: "RewindEdit",
  props: EditItem.props,
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) =>
      $.run(
        BeginEdit.make({ session: $.props.session, input: $.props.seq }).pipe(
          Command.map(() => Message.Begun()),
        ),
      ),
    // The tab is there, so this only gives the focus to its message field.
    Begun: ($) =>
      $.run(Layout.open(Conversation, { session: $.props.session }, { where: "replace" })),
  },
  view: (h) =>
    h.button
      .class(styles.button)
      .attrs({ type: "button", "data-testid": "rewind-ui/edit" })
      .on("click", Message.Pressed())
      .children(icon(h, "pencil", styles.icon), "Edit"),
});

export const editItem = EditItem.toLayer(View).pipe(Layer.provide(begin));
