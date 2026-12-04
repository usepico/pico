import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import type * as Core from "@pico/core";
import { type AnyAction, PluginId } from "@pico/plugin-api";

export interface Definition extends Core.Definition {
  readonly settings: Schema.Codec<unknown, unknown> | undefined;
}

export interface Unusable {
  readonly id?: PluginId;
  readonly message: string;
}

const isAction = (value: unknown): value is AnyAction =>
  Predicate.hasProperty(value, "name") && Predicate.isString(value.name);

const isSettings = (value: unknown): value is Schema.Codec<unknown, unknown> =>
  Schema.isSchema(value);

const isSetup = (value: unknown): value is Core.Definition["setup"] => Predicate.isFunction(value);

const Dependency = Schema.Struct({ id: PluginId });

const Shape = Schema.Struct({
  api: Schema.Struct({
    id: PluginId,
    actions: Schema.Record(Schema.String, Schema.declare(isAction, { expected: "an action" })),
  }),
  settings: Schema.UndefinedOr(Schema.declare(isSettings, { expected: "a Schema" })),
  requires: Schema.Array(Dependency),
  optional: Schema.Array(Dependency),
  setup: Schema.declare(isSetup, { expected: "a function" }),
});

const isDefinition = Schema.is(Shape);

const declaresEnabled = (settings: Schema.Codec<unknown, unknown>): boolean => {
  const encoded = SchemaAST.toEncoded(settings.ast);
  return (
    SchemaAST.isObjects(encoded) &&
    encoded.propertySignatures.some(({ name }) => name === "enabled")
  );
};

export const definitionIn = (exported: unknown): Result.Result<Definition, Unusable> => {
  if (!isDefinition(exported)) {
    const issue = Result.match(Schema.decodeUnknownResult(Shape)(exported), {
      onSuccess: () => "",
      onFailure: (error) => `: ${error.message}`,
    });
    return Result.fail({
      message: `its default export is not a Plugin.define(...) value${issue}`,
    });
  }
  if (exported.settings !== undefined && declaresEnabled(exported.settings))
    return Result.fail({
      id: exported.api.id,
      message:
        "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
    });
  return Result.succeed(exported);
};
