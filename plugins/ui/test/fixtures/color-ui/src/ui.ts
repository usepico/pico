import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Control, ControlEvent, SettingsUi } from "@usepico/settings-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const ColorControl = Control("acme/color-ui/color");

const Message = UiSchema.TaggedEnum({ Chose: { color: Schema.String } });

const swatches = ["#ef476f", "#ffd166", "#06d6a0"];

const ColorView = Html.component({
  name: "ColorView",
  props: ColorControl.props,
  model: Schema.Struct({}),
  message: Message,
  events: ControlEvent,
}).make({
  init: () => ({}),
  update: { Chose: ($, { color }) => $.emit(ControlEvent.Changed({ value: color })) },
  view: (h) =>
    h.div
      .attrs({ role: "radiogroup", "aria-labelledby": h.props.labelledBy })
      .style({ display: "flex", gap: "8px", marginTop: "6px" })
      .children(
        swatches.map((color) =>
          h.button
            .key(color)
            .attrs({
              type: "button",
              role: "radio",
              "aria-label": color,
              "aria-checked": h.props.value === color ? "true" : "false",
            })
            .style({
              width: "44px",
              height: "36px",
              borderRadius: "8px",
              border:
                h.props.value === color ? "2px solid var(--foreground)" : "1px solid var(--border)",
              background: color,
            })
            .on("click", Message.Chose({ color })),
        ),
      ),
});

export default UiPlugin.define(UiPlugin.api("acme/color-ui", { features: [ColorControl] }), {
  features: ColorControl.toLayer(ColorView),
  hooks: [
    SettingsUi.hooks.controls.on("extend", (all) => ({
      ...all,
      "acme/notes/Color": "acme/color-ui/color",
    })),
  ],
});
