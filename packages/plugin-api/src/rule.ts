import * as Schema from "effect/Schema";
import type { Caller } from "./call.ts";
import type { Json } from "./content.ts";
import type { ActionName, CallId, PluginId, SessionId } from "./ids.ts";

export interface CallFacts {
  readonly action: ActionName;
  readonly plugin: PluginId;
  readonly kind: "query" | "command";
  readonly by: Caller;
  readonly root: Caller;
  readonly parent?: CallId;
  readonly session?: SessionId;
  readonly input: Json;
}

export const Pointer = Schema.String.check(
  Schema.isPattern(/^(?:\/(?:[^~/]|~[01])*)*$/, {
    expected: "a JSON Pointer (RFC 6901), such as /input/command",
  }),
);
export type Pointer = typeof Pointer.Type;

export type Rule =
  | { readonly _tag: "And"; readonly rules: ReadonlyArray<Rule> }
  | { readonly _tag: "Or"; readonly rules: ReadonlyArray<Rule> }
  | { readonly _tag: "Not"; readonly rule: Rule }
  | { readonly _tag: "Eq"; readonly target: Pointer; readonly is: string | number | boolean | null }
  | {
      readonly _tag: "Regex";
      readonly target: Pointer;
      readonly regex: string;
      readonly flags?: string;
    }
  | { readonly _tag: "Exists"; readonly target: Pointer }
  | { readonly _tag: "Some"; readonly target: Pointer; readonly rule: Rule }
  | { readonly _tag: "Every"; readonly target: Pointer; readonly rule: Rule };

const inner = Schema.suspend((): Schema.Codec<Rule> => Rule);

const compiles = Schema.makeFilter<{ readonly regex: string; readonly flags?: string }>(
  ({ regex, flags }) => {
    try {
      new RegExp(regex, flags);
      return undefined;
    } catch (error) {
      return { path: ["regex"], issue: String(error) };
    }
  },
  { expected: "a regex that compiles" },
);

export const Rule: Schema.Codec<Rule> = Schema.Union([
  Schema.TaggedStruct("And", { rules: Schema.Array(inner) }),
  Schema.TaggedStruct("Or", { rules: Schema.Array(inner) }),
  Schema.TaggedStruct("Not", { rule: inner }),
  Schema.TaggedStruct("Eq", {
    target: Pointer,
    is: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]),
  }),
  Schema.TaggedStruct("Regex", {
    target: Pointer,
    regex: Schema.String,
    flags: Schema.optionalKey(Schema.String),
  }).check(compiles),
  Schema.TaggedStruct("Exists", { target: Pointer }),
  Schema.TaggedStruct("Some", { target: Pointer, rule: inner }),
  Schema.TaggedStruct("Every", { target: Pointer, rule: inner }),
]);
