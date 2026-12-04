import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type * as Core from "@pico/core";
import { ActionName, type AnyAction, PluginId } from "@pico/plugin-api";

export interface Definition extends Core.Definition {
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
});

const Dependency = Schema.Struct({ id: PluginId });

const Shape = Schema.Struct({
  api: Schema.Struct({ id: PluginId, actions: Schema.Record(Schema.String, Action) }),
  settings: Schema.UndefinedOr(Schema.declare(isSettings, { expected: "a Schema" })),
  requires: Schema.Array(Dependency),
  optional: Schema.Array(Dependency),
  setup: Schema.declare(isSetup, { expected: "a function" }),
});

const declaresEnabled = (encoded: SchemaAST.AST): boolean => {
  if (SchemaAST.isObjects(encoded))
    return encoded.propertySignatures.some(({ name }) => name === "enabled");
  if (SchemaAST.isUnion(encoded)) return encoded.types.some(declaresEnabled);
  if (SchemaAST.isSuspend(encoded)) return declaresEnabled(encoded.thunk());
  return false;
};

const checked = (exported: unknown) =>
  Effect.gen(function* () {
    const definition: Definition = yield* Schema.decodeUnknownEffect(Shape)(exported).pipe(
      Effect.mapError((error): Unusable => ({
        message: `its default export is not a Plugin.define(...) value: ${error.message}`,
      })),
    );
    const { settings } = definition;
    if (settings !== undefined && declaresEnabled(SchemaAST.toEncoded(settings.ast)))
      return yield* Effect.fail<Unusable>({
        id: definition.api.id,
        message:
          "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
      });
    return definition;
  });

export const definitionIn = (exported: unknown): Effect.Effect<Definition, Unusable> =>
  checked(exported).pipe(
    Effect.catchDefect((defect) =>
      Effect.fail({
        message: `its default export threw while the host read it: ${defect instanceof Error ? defect.message : String(defect)}`,
      }),
    ),
  );
