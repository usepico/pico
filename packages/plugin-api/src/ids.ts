import * as Schema from "effect/Schema";
import { kebab } from "./names.ts";

export const SessionId = Schema.NonEmptyString.pipe(Schema.brand("SessionId"));
export type SessionId = typeof SessionId.Type;

export const InputId = Schema.NonEmptyString.pipe(Schema.brand("InputId"));
export type InputId = typeof InputId.Type;

export const CallId = Schema.NonEmptyString.pipe(Schema.brand("CallId"));
export type CallId = typeof CallId.Type;

export const ActionName = Schema.NonEmptyString.pipe(Schema.brand("ActionName"));
export type ActionName = typeof ActionName.Type;

export const DefinedActionName = ActionName.check(
  Schema.isPattern(new RegExp(`^${kebab}(?:_${kebab})?$`), {
    expected: "an action name, <kebab> or <kebab>_<kebab>",
  }),
);

export const PluginId = Schema.String.check(
  Schema.isPattern(new RegExp(`^${kebab}/${kebab}$`), {
    expected: "a plugin id, <scope>/<name> in lowercase kebab",
  }),
).pipe(Schema.brand("PluginId"));
export type PluginId = typeof PluginId.Type;

export const Seq = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Seq"));
export type Seq = typeof Seq.Type;
