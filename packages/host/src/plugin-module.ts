import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import * as Stream from "effect/Stream";
import { ActionFailed, ActionName, type AnyAction, PluginName } from "@pico/kernel-api";
import type { HostPlugin } from "./host-plugin.ts";
import { messageOf } from "./issue-message.ts";

const importTimeout = Duration.seconds(10);

// A schema of the plugin's own copy of effect passes too: effect marks a schema with a string key.
const AnySchema = Schema.declare(Schema.isSchema, { expected: "a Schema" });

const Named = { name: Schema.String, plugin: Schema.String, description: Schema.String };

interface Member {
  readonly name: string;
  readonly plugin: string;
}

interface Members {
  readonly name: string;
  readonly actions: Readonly<Record<string, Member>>;
  readonly hooks: Readonly<Record<string, Member>>;
}

const isMemberName = Schema.is(ActionName);

const issue = (path: ReadonlyArray<string>, message: string): Schema.FilterIssue => ({
  path,
  issue: message,
});

// The rules Plugin.api enforces, and each action and hook must carry its own plugin's name, so a
// plugin cannot answer for another's.
const owned = (api: Members): ReadonlyArray<Schema.FilterIssue> =>
  (["actions", "hooks"] as const).flatMap((group) =>
    Object.entries(api[group]).flatMap(([key, member]) => [
      ...(isMemberName(`${api.name}/${key}`)
        ? []
        : [issue([group, key], `Expected a key in lowercase kebab, got "${key}"`)]),
      ...(group === "hooks" && Object.hasOwn(api.actions, key)
        ? [issue([group, key], `Expected a key no action has, got "${key}"`)]
        : []),
      ...(member.name === `${api.name}/${key}`
        ? []
        : [issue([group, key, "name"], `Expected "${api.name}/${key}", got "${member.name}"`)]),
      ...(member.plugin === api.name
        ? []
        : [issue([group, key, "plugin"], `Expected "${api.name}", got "${member.plugin}"`)]),
    ]),
  );

const Definition = Schema.Struct({
  api: Schema.Struct({
    name: PluginName,
    actions: Schema.Record(
      Schema.String,
      Schema.Struct({
        ...Named,
        kind: Schema.Literals(["query", "command"]),
        input: AnySchema,
        output: AnySchema,
        stream: Schema.Boolean,
      }),
    ),
    hooks: Schema.Record(
      Schema.String,
      Schema.Struct({ ...Named, value: AnySchema, onFailure: Schema.Literals(["skip", "fail"]) }),
    ),
  }).check(Schema.makeFilter(owned)),
  requires: Schema.Array(Schema.Struct({ name: PluginName })),
  setup: Schema.declare(Predicate.isFunction, { expected: "a function" }),
  defaultEnabled: Schema.Boolean,
  settings: Schema.UndefinedOr(AnySchema),
});

const Handler = Schema.Struct({
  run: Schema.declare(Predicate.isFunction, { expected: "a function" }),
});

interface Handler {
  readonly run: (input: unknown, call: unknown) => unknown;
  readonly timeout?: unknown;
}

// The kernel tells an expected failure by the ActionFailed class of its own kernel-api copy and
// reports any other failure as unexpected, so the plugin's ActionFailed is made again as the host's.
const hostFailure = (error: unknown) =>
  Predicate.isTagged(error, "ActionFailed") &&
  Predicate.hasProperty(error, "message") &&
  Predicate.isString(error.message)
    ? ActionFailed.failed(error.message)
    : error;

const ofHost = (action: AnyAction, handler: Handler): Handler => ({
  timeout: handler.timeout,
  run: (input, call) => {
    const result = handler.run(input, call);
    if (!Effect.isEffect(result)) return result;
    const ran = Effect.mapError(result, hostFailure);
    return action.stream
      ? Effect.map(ran, (stream) =>
          Stream.isStream(stream) ? Stream.mapError(stream, hostFailure) : stream,
        )
      : ran;
  },
});

// The kernel reads a handler for each action from the setup's result as soon as the setup ends,
// outside the part of the boot that turns a failing setup's plugin off. A plugin with no actions
// may return anything.
const checkedSetup = (definition: HostPlugin["definition"]): HostPlugin["definition"]["setup"] => {
  const { actions } = definition.api;
  if (Record.isEmptyRecord(actions)) return definition.setup;
  return (settings) => {
    const handlers = Schema.Struct(Record.map(actions, () => Handler));
    return Effect.flatMap(definition.setup(settings), (result) =>
      SchemaParser.decodeUnknownEffect(handlers, { errors: "all" })(result).pipe(
        Effect.mapError(
          (issue) => `its result is not a handler for each action: ${messageOf(issue)}`,
        ),
        Effect.map(() =>
          Record.map(actions, (action, key) =>
            ofHost(action, (result as Record.ReadonlyRecord<string, Handler>)[key] as Handler),
          ),
        ),
      ),
    );
  };
};

// The plugin may throw anything, and printing some values throws again, such as Object.create(null).
const failure = (error: unknown): string =>
  Result.getOrElse(
    Result.try(() =>
      error instanceof Error
        ? String(error.message)
        : typeof error === "string"
          ? error
          : Formatter.format(error),
    ),
    () => "a value that cannot be printed",
  );

// The export is the plugin's own code: a getter or a proxy in it may throw while the host reads it.
export const definitionOf = (module: unknown): Effect.Effect<HostPlugin["definition"], string> =>
  Effect.gen(function* () {
    const exported = Predicate.hasProperty(module, "default") ? module.default : undefined;
    yield* SchemaParser.decodeUnknownEffect(Definition, { errors: "all" })(exported).pipe(
      Effect.mapError(
        (issue) => `its default export is not a plugin definition: ${messageOf(issue)}`,
      ),
    );
    // The decoded copy drops the fields the shape leaves out, so the kernel gets the export itself.
    const definition = exported as HostPlugin["definition"];
    return { ...definition, setup: checkedSetup(definition) };
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(`reading its default export failed: ${failure(defect)}`),
    ),
  );

// A module that never finishes loading cannot be stopped; the host goes on without it.
export const imported = (entry: string): Effect.Effect<HostPlugin["definition"], string> =>
  Effect.tryPromise({
    try: (): Promise<unknown> => import(entry),
    catch: (error) => `its module failed to load: ${failure(error)}`,
  }).pipe(
    Effect.timeoutOrElse({
      duration: importTimeout,
      orElse: () =>
        Effect.fail(`loading its module took longer than ${Duration.format(importTimeout)}`),
    }),
    Effect.flatMap(definitionOf),
  );
