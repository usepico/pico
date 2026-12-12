import * as Schema from "effect/Schema";

export const Settings = Schema.Struct({ authFile: Schema.optionalKey(Schema.String) });
export type Settings = typeof Settings.Type;
