import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import { PluginName } from "@pico/kernel-api";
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

// Each action and hook must carry its own plugin's name, so a plugin cannot answer for another's.
const owned = (api: Members): ReadonlyArray<Schema.FilterIssue> =>
  (["actions", "hooks"] as const).flatMap((group) =>
    Object.entries(api[group]).flatMap(([key, member]) => [
      ...(member.name === `${api.name}/${key}`
        ? []
        : [
            {
              path: [group, key, "name"],
              issue: `Expected "${api.name}/${key}", got "${member.name}"`,
            },
          ]),
      ...(member.plugin === api.name
        ? []
        : [
            {
              path: [group, key, "plugin"],
              issue: `Expected "${api.name}", got "${member.plugin}"`,
            },
          ]),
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

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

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
    return exported as HostPlugin["definition"];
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
