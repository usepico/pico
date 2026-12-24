import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { ModelPicker, ModelsUi } from "./api.ts";
import { Switch } from "./ui/commands.ts";
import { ModelPickerView } from "./ui/model-picker.ts";

export default UiPlugin.define(ModelsUi, {
  features: ModelPicker.toLayer(ModelPickerView).pipe(Layer.provide(Switch.layer)),
});
