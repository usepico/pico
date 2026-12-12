import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { ModelRef } from "./model.ts";
import { pi } from "./pi.ts";

const inCatalog = (ref: ModelRef) =>
  Effect.flatMap(pi, ({ catalogModel }) => {
    const found = catalogModel(ref);
    return typeof found === "string"
      ? Effect.fail(new SchemaIssue.InvalidValue({ message: found }))
      : Effect.succeed(ref);
  });

export const CatalogModelRef = ModelRef.pipe(
  Schema.decodeTo(
    ModelRef,
    SchemaTransformation.transformEffect({
      decode: inCatalog,
      encode: (ref: ModelRef) => Effect.succeed(ref),
    }),
  ),
);

const shape = /^([^/#]+)\/([^#]+)(?:#(.+))?$/u;

const refOf = (text: string): Effect.Effect<ModelRef, SchemaIssue.Issue> => {
  const match = shape.exec(text);
  if (match === null)
    return Effect.fail(
      new SchemaIssue.InvalidValue({
        message: `${text} is not a model; write it as <provider>/<model> or <provider>/<model>#<effort>`,
      }),
    );
  const [, provider = "", model = "", effort] = match;
  return Effect.succeed(effort === undefined ? { provider, model } : { provider, model, effort });
};

const textOf = ({ provider, model, effort }: ModelRef): string =>
  `${provider}/${model}${effort === undefined ? "" : `#${effort}`}`;

export const CatalogModelName = Schema.String.pipe(
  Schema.decodeTo(
    ModelRef,
    SchemaTransformation.transformEffect({
      decode: (text: string) => Effect.flatMap(refOf(text), inCatalog),
      encode: (ref: ModelRef) => Effect.succeed(textOf(ref)),
    }),
  ),
);
