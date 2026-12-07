import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { ModelRef } from "@pico/plugin-api";
import { pi } from "./pi.ts";

const shape = /^([^/#]+)\/([^#]+)(?:#(.+))?$/u;

export const modelText = ({ provider, model, effort }: ModelRef): string =>
  `${provider}/${model}${effort === undefined ? "" : `#${effort}`}`;

export const catalogRef = (text: string): Effect.Effect<ModelRef | string> => {
  const match = shape.exec(text);
  if (match === null)
    return Effect.succeed(
      `${text} is not a model; write it as <provider>/<model> or <provider>/<model>#<effort>`,
    );
  const [, provider = "", model = "", effort] = match;
  const ref = effort === undefined ? { provider, model } : { provider, model, effort };
  return Effect.map(pi, ({ catalogModel }) => {
    const found = catalogModel(ref);
    return typeof found === "string" ? found : ref;
  });
};

const checked = (text: string) =>
  Effect.flatMap(catalogRef(text), (found) =>
    typeof found === "string"
      ? Effect.fail(new SchemaIssue.InvalidValue({ message: found }))
      : Effect.succeed(found),
  );

export const CatalogModelName = Schema.String.pipe(
  Schema.decodeTo(
    ModelRef,
    SchemaTransformation.transformEffect({
      decode: checked,
      encode: (ref: ModelRef) => Effect.succeed(modelText(ref)),
    }),
  ),
);

// Text with a "/" names a model, which the catalog must know; any other text is a role.
export const ModelChoice = Schema.String.pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transformEffect({
      decode: (text: string) =>
        text.includes("/") ? Effect.as(checked(text), text) : Effect.succeed(text),
      encode: (text: string) => Effect.succeed(text),
    }),
  ),
);
