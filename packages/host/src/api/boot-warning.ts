import * as Schema from "effect/Schema";
import { PluginId } from "@pico/plugin-api";

export const BootWarning = Schema.Union([
  Schema.TaggedStruct("UnknownKey", { key: Schema.String }),
  Schema.TaggedStruct("UnknownPlugin", {
    id: Schema.String,
    unloaded: Schema.Array(Schema.String),
  }),
  Schema.TaggedStruct("IgnoredTable", { id: PluginId }),
]);
export type BootWarning = typeof BootWarning.Type;
