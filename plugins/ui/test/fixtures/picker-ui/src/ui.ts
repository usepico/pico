import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlFiles from "effect/ui/html/HtmlFiles";
import { UiPlugin } from "@usepico/ui/client";

class Picker extends Feature.Service<Picker>()("acme/picker-ui/picker", {
  props: Schema.Struct({}),
}) {}

const Message = UiSchema.TaggedEnum({
  ClickedChoose: {},
  Picked: { names: Schema.Array(Schema.String) },
});

const PickerView = Html.component({
  name: "Picker",
  props: Picker.props,
  model: Schema.Struct({ names: Schema.Array(Schema.String) }),
  message: Message,
}).make({
  init: () => ({ names: [] }),
  update: {
    ClickedChoose: ($) =>
      $.run(
        HtmlFiles.pick(({ files }) => Message.Picked({ names: files.map(({ name }) => name) })),
      ),
    Picked: ($, { names }) => $.set({ names }),
  },
  view: (h, { names }) =>
    h.section
      .attr("aria-label", "Picker")
      .children(
        h.button.on("click", Message.ClickedChoose()).children("Choose a file"),
        h.p(names.length === 0 ? "No file chosen" : `Chosen: ${names.join(", ")}`),
      ),
});

export default UiPlugin.define(UiPlugin.api("acme/picker-ui", { features: [Picker] }), {
  features: Picker.toLayer(PickerView),
  tabs: [Picker],
});
