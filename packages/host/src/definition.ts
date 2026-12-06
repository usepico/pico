import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type * as Core from "@pico/core";
import { ActionName, type AnyAction, PluginId } from "@pico/plugin-api";
import { textOf } from "./thrown.ts";

export interface Definition extends Core.Definition {
  readonly defaultEnabled: boolean;
  readonly settings: Schema.Codec<unknown, unknown> | undefined;
}

export interface Unusable {
  readonly id?: PluginId;
  readonly message: string;
}

const isCodec = (value: unknown): value is AnyAction["input"] => Schema.isSchema(value);

const isSettings = (value: unknown): value is Schema.Codec<unknown, unknown> =>
  Schema.isSchema(value);

const isSetup = (value: unknown): value is Core.Definition["setup"] => Predicate.isFunction(value);

const Codec = Schema.declare(isCodec, { expected: "a Schema" });

const Action = Schema.Struct({
  name: ActionName,
  plugin: PluginId,
  kind: Schema.Literals(["query", "command"]),
  description: Schema.String,
  expose: Schema.Literals(["eager", "deferred", "never"]),
  session: Schema.Boolean,
  input: Codec,
  output: Codec,
  timeout: Schema.UndefinedOr(Schema.declare(Duration.isDuration, { expected: "a Duration" })),
  replaySafe: Schema.Boolean,
  delegates: Schema.Boolean,
  stream: Schema.Boolean,
});

const Dependency = Schema.Struct({ id: PluginId });

const Shape = Schema.Struct({
  api: Schema.Struct({ id: PluginId, actions: Schema.Record(Schema.String, Action) }),
  defaultEnabled: Schema.Boolean,
  settings: Schema.UndefinedOr(Schema.declare(isSettings, { expected: "a Schema" })),
  requires: Schema.Array(Dependency),
  optional: Schema.Array(Dependency),
  setup: Schema.declare(isSetup, { expected: "a function" }),
});

const Identified = Schema.Struct({ api: Schema.Struct({ id: PluginId }) });

const declaresEnabled = (encoded: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(encoded)) return false;
  seen.add(encoded);
  if (SchemaAST.isObjects(encoded))
    return encoded.propertySignatures.some(({ name }) => name === "enabled");
  if (SchemaAST.isUnion(encoded))
    return encoded.types.some((member) => declaresEnabled(member, seen));
  if (SchemaAST.isSuspend(encoded)) return declaresEnabled(encoded.thunk(), seen);
  return false;
};

const checked = (exported: unknown): Effect.Effect<Definition, string> =>
  Effect.gen(function* () {
    const definition: Definition = yield* Schema.decodeUnknownEffect(Shape)(exported).pipe(
      Effect.mapError(
        (error) => `its default export is not a Plugin.define(...) value: ${error.message}`,
      ),
    );
    const { api, settings } = definition;
    const strays = Object.values(api.actions).filter(({ plugin }) => plugin !== api.id);
    if (strays.length > 0)
      return yield* Effect.fail(
        strays
          .map(({ name, plugin }) => `its action ${name} belongs to ${plugin}, not to ${api.id}`)
          .join("; "),
      );
    const misshapenStreams = Object.values(api.actions).filter(
      ({ stream, kind, expose }) => stream && (kind !== "query" || expose !== "never"),
    );
    if (misshapenStreams.length > 0)
      return yield* Effect.fail(
        misshapenStreams
          .map(
            ({ name, kind, expose }) =>
              `its streaming action ${name} must be a query with expose never, but it is a ${kind} with expose ${expose}`,
          )
          .join("; "),
      );
    if (settings !== undefined && declaresEnabled(SchemaAST.toEncoded(settings.ast)))
      return yield* Effect.fail(
        "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
      );
    return definition;
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.fail(`its default export threw while the host read it: ${textOf(defect)}`),
    ),
  );

const idIn = (exported: unknown): Effect.Effect<Pick<Unusable, "id">> =>
  Schema.decodeUnknownEffect(Identified)(exported).pipe(
    Effect.map(({ api }) => ({ id: api.id })),
    Effect.catchCause(() => Effect.succeed({})),
  );

export const definitionIn = (exported: unknown): Effect.Effect<Definition, Unusable> =>
  checked(exported).pipe(
    Effect.catch((message) =>
      Effect.flatMap(idIn(exported), (known) => Effect.fail({ ...known, message })),
    ),
  );
