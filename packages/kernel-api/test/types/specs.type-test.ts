// Compiled by `bun run typecheck` and never run.
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Caller } from "./plugins.ts";

const Text = Schema.Struct({ text: Schema.String });

// An action spec has no field for the loop: expose, session, replaySafe, delegates.
export const specWithExpose = Action.query({
  description: "Answer.",
  // @ts-expect-error spec field: expose
  expose: "eager",
  output: Text,
});
export const specWithSession = Action.query({
  description: "Answer.",
  // @ts-expect-error spec field: session
  session: true,
  output: Text,
});
export const specWithReplaySafe = Action.command({
  description: "Answer.",
  // @ts-expect-error spec field: replaySafe
  replaySafe: true,
  output: Text,
});
export const specWithDelegates = Action.command({
  description: "Answer.",
  // @ts-expect-error spec field: delegates
  delegates: true,
  output: Text,
});
interface TextSpec {
  readonly description: string;
  readonly input: typeof Text;
  readonly output: typeof Text;
}
declare const specMaybeExposed: TextSpec | (TextSpec & { readonly expose: "eager" });
// @ts-expect-error spec field: in one member of a union, expose
export const unionSpecWithExpose = Action.query(specMaybeExposed);

// An action spec has no name; an action is named <plugin name>/<key>.
export const specWithName = Action.query({
  description: "Answer.",
  // @ts-expect-error spec field: name
  name: "caller_command",
  output: Text,
});
// @ts-expect-error action name: not <name>_<key>
export const underscoreActionName: "caller_command" = Caller.actions.command.name;
// @ts-expect-error hook name: not <name>.<key>
export const dottedHookName: "caller.text" = Caller.hooks.text.name;

// A hook spec has a description, a value schema and a failure policy, and nothing else.
// @ts-expect-error hook spec: no description
export const hookWithoutDescription = Hook.define({ value: Schema.String, onFailure: "skip" });
// @ts-expect-error hook spec: a bare schema
export const hookFromSchema = Hook.define(Schema.String);
// @ts-expect-error hook spec: no value
export const hookWithoutValue = Hook.define({
  description: "Runs with a text.",
  onFailure: "skip",
});
export const hookWithExtraField = Hook.define({
  description: "Runs with a text.",
  value: Schema.String,
  onFailure: "skip",
  // @ts-expect-error hook spec: an extra field
  order: 1,
});
// A hook spec says what a handler's failure does, "skip" or "fail", and has no default.
// @ts-expect-error hook spec: no onFailure
export const hookWithoutOnFailure = Hook.define({
  description: "Runs with a text.",
  value: Schema.String,
});
export const hookWithUnknownOnFailure = Hook.define({
  description: "Runs with a text.",
  value: Schema.String,
  // @ts-expect-error hook spec: onFailure neither skip nor fail
  onFailure: "maybe",
});

// An input is an object with at least one field; an action that takes nothing leaves input out.
export const emptyStructInput = Action.command({
  description: "Answer.",
  // @ts-expect-error input: an empty Struct
  input: Schema.Struct({}),
  output: Text,
});
const NoFields = Schema.Struct({});
export const emptyStructInputByName = Action.command({
  description: "Answer.",
  // @ts-expect-error input: a named empty Struct
  input: NoFields,
  output: Text,
});

// A fixed timeout is a Duration.
export const numberTimeout = Action.command({
  description: "Answer.",
  // @ts-expect-error spec timeout: a number
  timeout: 1_800_000,
  output: Text,
});

// Only a query streams, and a stream query has no timeout.
export const streamingCommand = Action.command({
  description: "Answer.",
  // @ts-expect-error stream: a command
  stream: true,
  output: Text,
});
// @ts-expect-error stream: a fixed timeout
export const timedStreamQuery = Action.query({
  description: "Answer.",
  stream: true,
  timeout: Duration.minutes(5),
  output: Text,
});

// A plugin name is <scope>/<name> in lowercase kebab, in every member of a union.
// @ts-expect-error plugin name: capitals
export const capitalName = Plugin.api("Test/Caller", {});
declare const goodOrBadName: "test/good" | "Test/bad";
// @ts-expect-error plugin name: one bad member of a union
export const unionName = Plugin.api(goodOrBadName, {});

const answer = Action.query({ description: "Answer.", output: Text });
const textHook = Hook.define({
  description: "Runs with a text.",
  value: Schema.String,
  onFailure: "skip",
});

// An action key and a hook key are one lowercase kebab segment.
export const underscoreKey = Plugin.api("test/keys", {
  // @ts-expect-error action key: underscore
  actions: { log_entries: answer },
});
export const camelKey = Plugin.api("test/keys", {
  // @ts-expect-error action key: capitals
  actions: { logEntries: answer },
});
export const dottedKey = Plugin.api("test/keys", {
  // @ts-expect-error action key: dot
  actions: { "log.entries": answer },
});
export const slashedKey = Plugin.api("test/keys", {
  // @ts-expect-error action key: slash
  actions: { "log/entries": answer },
});
export const emptyKey = Plugin.api("test/keys", {
  // @ts-expect-error action key: empty
  actions: { "": answer },
});
export const camelHookKey = Plugin.api("test/keys", {
  // @ts-expect-error hook key: capitals
  hooks: { summaryPrompt: textHook },
});
export const slashedHookKey = Plugin.api("test/keys", {
  // @ts-expect-error hook key: slash
  hooks: { "summary/prompt": textHook },
});

// An action and a hook of one plugin cannot share a key, since they would share a name.
export const sharedKey = Plugin.api("test/keys", {
  actions: { text: answer },
  // @ts-expect-error shared key
  hooks: { text: textHook },
});

// An action map or a hook map has keys known at compile time, and is not a choice between maps.
const command = Action.command({ description: "Answer.", output: Schema.String });
declare const commandOrQuery:
  | { readonly command: typeof command }
  | { readonly query: typeof answer };
export const unionActionMap = Plugin.api("test/maps", {
  // @ts-expect-error action map: a union
  actions: commandOrQuery,
});
declare const commandOrBoth:
  | { readonly command: typeof command }
  | { readonly command: typeof command; readonly query: typeof answer };
export const overlappingActionMap = Plugin.api("test/maps", {
  // @ts-expect-error action map: an overlapping union
  actions: commandOrBoth,
});
declare const anyKeyActions: Record<string, typeof command>;
export const indexedActionMap = Plugin.api("test/maps", {
  // @ts-expect-error action map: any string key
  actions: anyKeyActions,
});
declare const textOrLine: { readonly text: typeof textHook } | { readonly line: typeof textHook };
export const unionHookMap = Plugin.api("test/maps", {
  // @ts-expect-error hook map: a union
  hooks: textOrLine,
});
