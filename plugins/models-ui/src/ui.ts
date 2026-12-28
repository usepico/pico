import * as Layer from "effect/Layer";
import { SettingsUi } from "@usepico/settings-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { ModelPicker, ModelSelect, ModelsUi, modelSelectName } from "./api.ts";
import { Switch } from "./ui/commands.ts";
import { ModelPickerView } from "./ui/model-picker.ts";
import { ModelSelectView } from "./ui/model-select.ts";

export default UiPlugin.define(ModelsUi, {
  features: Layer.mergeAll(
    ModelPicker.toLayer(ModelPickerView).pipe(Layer.provide(Switch.layer)),
    ModelSelect.toLayer(ModelSelectView),
  ),
  hooks: [
    SettingsUi.hooks.controls.on("extend", (all) => ({
      ...all,
      "pico/models/ModelRef": modelSelectName,
    })),
  ],
});
