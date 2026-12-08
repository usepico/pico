import * as Schema from "effect/Schema";
import { kebab } from "./names.ts";

export const CallId = Schema.NonEmptyString.pipe(Schema.brand("CallId"));
export type CallId = typeof CallId.Type;

export const ActionName = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}/${kebab}$`), {
    expected: "an action name, <scope>/<name>/<key> in lowercase kebab",
  }),
).pipe(Schema.brand("ActionName"));
export type ActionName = typeof ActionName.Type;

export const PluginId = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}$`), {
    expected: "a plugin id, <scope>/<name> in lowercase kebab",
  }),
).pipe(Schema.brand("PluginId"));
export type PluginId = typeof PluginId.Type;

export const kernelId = "pico/kernel";
export type KernelId = typeof kernelId & PluginId;
