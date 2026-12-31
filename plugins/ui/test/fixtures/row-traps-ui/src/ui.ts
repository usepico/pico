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

const Note = ItemView("acme/row-traps-ui/note");
const noteType = ActionName.make("acme/row-traps-ui/note");
const Bare = ItemView("acme/row-traps-ui/bare");
const bareType = ActionName.make("acme/row-traps-ui/bare");
const Field = ItemView("acme/row-traps-ui/field");
const fieldType = ActionName.make("acme/row-traps-ui/field");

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
    if (sending === "blank") return h.span;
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

const BareText = Html.component({
  name: "BareButton",
  props: Bare.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.button.attrs({ type: "button", "data-trap": "bare", "aria-label": "Bare" }).style({
      width: "24px",
      height: "24px",
    }),
});

const FieldText = Html.component({
  name: "FieldText",
  props: Field.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.input.attrs({ type: "text", "data-trap": "field", "aria-label": "Field" }),
});

const manyTypes = [0, 1, 2, 3, 4, 5].map((at) => ActionName.make(`acme/row-traps-ui/many-${at}`));
const Many = [0, 1, 2, 3, 4, 5].map((at) => ItemView(`acme/row-traps-ui/many-${at}`));
const manyLayers = Many.map((View, at) =>
  View.toLayer(
    Html.component({
      name: `Many${at}`,
      props: View.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.span
          .attr("data-trap", "many")
          .style({ display: "inline-block", width: "90px", flex: "none" })
          .children(`item ${at}`),
    }),
  ),
);

const wideLeft = ActionName.make("acme/row-traps-ui/wide-0");
const wideRight = ActionName.make("acme/row-traps-ui/wide-1");
const hollowLeft = ActionName.make("acme/row-traps-ui/hollow-0");
const hollowRight = ActionName.make("acme/row-traps-ui/hollow-1");
const Edge = ["wide-0", "wide-1", "hollow-0", "hollow-1"].map((name) =>
  ItemView(`acme/row-traps-ui/${name}`),
);
const edgeLayers = Edge.map((View, at) =>
  View.toLayer(
    Html.component({
      name: `Edge${at}`,
      props: View.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        at < 2
          ? h.span
              .attr("data-trap", "wide")
              .style({ display: "inline-block", width: "400px", flex: "none" })
              .children(`wide ${at}`)
          : h.span,
    }),
  ),
);

export default UiPlugin.define(
  UiPlugin.api("acme/row-traps-ui", { features: [Note, Bare, Field, ...Many, ...Edge] }),
  {
    features: Layer.mergeAll(
      Note.toLayer(NoteText),
      Bare.toLayer(BareText),
      Field.toLayer(FieldText),
      ...manyLayers,
      ...edgeLayers,
    ),
    replaces: Layer.mergeAll(SendButton.toLayer(SendTrap), AttachButton.toLayer(AttachTrap)),
    hooks: [
      ComposerUi.hooks.row.on("filter", (items) =>
        list === "empty"
          ? []
          : list === "nosend"
            ? items.filter(({ type }) => type !== itemTypes.send)
            : list === "wide"
              ? [{ type: wideLeft, side: "left" }, ...items, { type: wideRight, side: "right" }]
              : list === "hollow"
                ? [
                    { type: hollowLeft, side: "left" },
                    ...items,
                    { type: hollowRight, side: "right" },
                  ]
                : list === "many"
                  ? [...items, ...manyTypes.map((type) => ({ type, side: "left" as const }))]
                  : list === "bare"
                    ? [
                        { type: bareType, side: "left" },
                        ...items.filter(({ type }) => type !== itemTypes.send),
                        { type: fieldType, side: "right" },
                      ]
                    : list === "full"
                      ? [{ type: noteType, side: "left" }, ...items]
                      : items,
      ),
    ],
  },
);
