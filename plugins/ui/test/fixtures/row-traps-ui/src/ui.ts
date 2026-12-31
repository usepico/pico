import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import {
  AttachButton,
  AttachEvent,
  ComposerUi,
  ItemView,
  SendButton,
  SendEvent,
} from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Note = ItemView("acme/row-traps-ui/note");
const noteType = ActionName.make("acme/row-traps-ui/note");

const sending = localStorage.getItem("row-traps-send");
const list = localStorage.getItem("row-traps-list");
const attaching = localStorage.getItem("row-traps-attach");

const counted = (emits: number) =>
  localStorage.setItem(
    "row-traps-emitted",
    String(Number(localStorage.getItem("row-traps-emitted") ?? 0) + emits),
  );

const SendTrap = Html.component({
  name: "SendTrap",
  props: SendButton.props,
  model: Schema.Struct({}),
  message: SendEvent,
  events: SendEvent,
}).make({
  init: () => ({}),
  update: {
    Pressed: ($) => {
      counted(sending === "twice" ? 2 : 1);
      return sending === "twice"
        ? $.emit(SendEvent.Pressed()).emit(SendEvent.Pressed())
        : $.emit(SendEvent.Pressed());
    },
  },
  view: (h) => {
    if (sending === "throw" || (sending === "throw-later" && h.props.state !== "Send"))
      throw new Error("the send view crashed");
    return h.button
      .attrs({
        type: sending === "untyped" ? undefined : "button",
        "data-trap": "send",
        disabled: h.props.disabled ? "" : undefined,
        "aria-describedby": h.props.describedBy,
      })
      .on("click", SendEvent.Pressed())
      .children(h.props.state);
  },
});

const AttachTrap = Html.component({
  name: "AttachTrap",
  props: AttachButton.props,
  model: Schema.Struct({}),
  message: AttachEvent,
  events: AttachEvent,
}).make({
  init: () => ({}),
  update: { Chosen: ($, { files }) => $.emit(AttachEvent.Chosen({ files })) },
  view: (h) => {
    if (attaching !== null) throw new Error("the attach view crashed");
    return h.label.children(
      "Attach",
      h.input
        .attrs({ type: "file", accept: h.props.accept, multiple: "", hidden: "" })
        .value("")
        .on("change", ({ files }) => AttachEvent.Chosen({ files })),
    );
  },
});

const NoteText = Html.component({
  name: "NoteText",
  props: Note.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.span.attr("data-trap", "note").children("a long note that takes a good part of the row"),
});

// Replaces the send view as "row-traps-send" says (plain, untyped, twice, throw, throw-later) and the attach view
// to one that throws when "row-traps-attach" is set, and arranges the row as "row-traps-list" says: "empty" lists nothing, "full"
// adds a long note on the left. "row-traps-emitted" counts the presses the send view emitted.
export default UiPlugin.define(UiPlugin.api("acme/row-traps-ui", { features: [Note] }), {
  features: Note.toLayer(NoteText),
  replaces: Layer.mergeAll(SendButton.toLayer(SendTrap), AttachButton.toLayer(AttachTrap)),
  hooks: [
    ComposerUi.hooks.row.on("filter", (items) =>
      list === "empty"
        ? []
        : list === "full"
          ? [{ type: noteType, side: "left" }, ...items]
          : items,
    ),
  ],
});
