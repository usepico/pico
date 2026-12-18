import * as Schema from "effect/Schema";
import { Call } from "./call.ts";

export const Modifiers = Schema.Struct({
  meta: Schema.Boolean,
  shift: Schema.Boolean,
  alt: Schema.Boolean,
  ctrl: Schema.Boolean,
});
export type Modifiers = typeof Modifiers.Type;

export const Open = Schema.Struct({ call: Call, modifiers: Modifiers });
export type Open = typeof Open.Type;

export const KeyPress = Schema.Struct({ key: Schema.String, repeat: Schema.Boolean });
export type KeyPress = typeof KeyPress.Type;
