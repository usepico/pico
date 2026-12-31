import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import {
  AttachButton,
  AttachEvent,
  ComposerUi,
  ItemView,
  itemTypes,
  SendButton,
  SendEvent,
} from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import styles from "./attach.module.css";

const Branch = ItemView("acme/row-ui/branch");

const branchType = ActionName.make("acme/row-ui/branch");

const text = {
  background: "var(--primary)",
  color: "var(--primary-foreground)",
  border: "0",
  borderRadius: "6px",
  padding: "4px 10px",
  font: "inherit",
};

const SendText = Html.component({
  name: "SendText",
  props: SendButton.props,
  model: Schema.Struct({}),
  message: SendEvent,
  events: SendEvent,
}).make({
  init: () => ({}),
  update: { Pressed: ($) => $.emit(SendEvent.Pressed()) },
  view: (h) =>
    h.button
      .attrs({
        type: "button",
        "data-row-ui": "send",
        disabled: h.props.disabled ? "" : undefined,
        "aria-describedby": h.props.describedBy,
      })
      .style(text)
      .on("click", SendEvent.Pressed())
      .children(h.props.state),
});

const AttachText = Html.component({
  name: "AttachText",
  props: AttachButton.props,
  model: Schema.Struct({}),
  message: AttachEvent,
  events: AttachEvent,
}).make({
  init: () => ({}),
  update: { Chosen: ($, { files }) => $.emit(AttachEvent.Chosen({ files })) },
  view: (h) =>
    h.label.class(styles.attach).children(
      "Attach",
      h.input
        .class(styles.hidden)
        .attrs({
          type: "file",
          accept: h.props.accept,
          multiple: "",
          "aria-label": "Attach images",
        })
        .value("")
        .on("change", ({ files }) => AttachEvent.Chosen({ files })),
    ),
});

const BranchChip = Html.component({
  name: "BranchChip",
  props: Branch.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.span
      .attr("data-row-ui", "branch")
      .style({ padding: "0 8px", fontSize: "12px" })
      .children("main"),
});

// Send first and the branch beside it on the left; attach and then the model picker at the right end. Whatever
// else a handler listed, such as the context meter, is dropped.
export default UiPlugin.define(UiPlugin.api("acme/row-ui", { features: [Branch] }), {
  features: Branch.toLayer(BranchChip),
  replaces: Layer.mergeAll(SendButton.toLayer(SendText), AttachButton.toLayer(AttachText)),
  hooks: [
    ComposerUi.hooks.row.on("filter", () => [
      { type: itemTypes.send, side: "left" },
      { type: branchType, side: "left" },
      { type: itemTypes.attach, side: "right" },
      { type: itemTypes.model, side: "right" },
    ]),
  ],
});
