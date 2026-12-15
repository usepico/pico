import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import type { HostPlugin } from "./host-plugin.ts";
import { messageOf } from "./issue-message.ts";

const importTimeout = Duration.seconds(10);

// A schema of the plugin's own copy of effect passes too: effect marks a schema with a string key.
const AnySchema = Schema.declare(Schema.isSchema, { expected: "a Schema" });

const Named = { name: Schema.String, plugin: Schema.String, description: Schema.String };

const Definition = Schema.Struct({
  api: Schema.Struct({
    name: Schema.String,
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
  }),
  requires: Schema.Array(Schema.Struct({ name: Schema.String })),
  setup: Schema.declare(Predicate.isFunction, { expected: "a function" }),
  defaultEnabled: Schema.Boolean,
  settings: Schema.UndefinedOr(AnySchema),
});

const definitionOf = (module: unknown): Result.Result<HostPlugin["definition"], string> => {
  const exported = Predicate.hasProperty(module, "default") ? module.default : undefined;
  const shape = SchemaParser.decodeUnknownResult(Definition, { errors: "all" })(exported);
  return Result.isFailure(shape)
    ? Result.fail(`its default export is not a plugin definition: ${messageOf(shape.failure)}`)
    : // The decoded copy drops the fields the shape leaves out, so the kernel gets the export itself.
      Result.succeed(exported as HostPlugin["definition"]);
};

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error));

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
    Effect.flatMap((module) => Effect.fromResult(definitionOf(module))),
  );
