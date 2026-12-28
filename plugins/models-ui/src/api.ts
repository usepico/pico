import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { Plugin } from "@usepico/kernel-api";
import { Control } from "@usepico/settings-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

export { ModelName, modelLabel, readyModels } from "./ready-models.ts";

export const ModelsUiApi = Plugin.api("pico/models-ui", {});

export const ModelPickerEvent = UiSchema.TaggedEnum({
  Reported: { problem: Schema.NullOr(Schema.String) },
});

export class ModelPicker extends Feature.Service<ModelPicker>()("pico/models-ui/model-picker", {
  props: Schema.Struct({ session: SessionId }),
  events: ModelPickerEvent,
}) {}

export const ModelSelect = Control("pico/models-ui/model-select");
export const modelSelectName = "pico/models-ui/model-select";

export const ModelsUi = UiPlugin.api("pico/models-ui", { features: [ModelPicker, ModelSelect] });
