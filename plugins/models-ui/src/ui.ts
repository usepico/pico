import { UiPlugin } from "@usepico/ui/client";
import { ModelPicker, ModelsUi } from "./api.ts";
import { ModelPickerView } from "./ui/model-picker.ts";

export default UiPlugin.define(ModelsUi, { features: ModelPicker.toLayer(ModelPickerView) });
