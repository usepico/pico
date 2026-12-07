import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { ModelRef } from "@pico/plugin-api";
import { catalogModel, modelText } from "./catalog.ts";

const shape = /^([^/#]+)\/([^#]+)(?:#(.+))?$/u;

export const parseModelName = (text: string): ModelRef | string => {
  const match = shape.exec(text);
  if (match === null)
    return `${text} is not a model; write it as <provider>/<model> or <provider>/<model>#<effort>`;
  const [, provider = "", model = "", effort] = match;
  const ref = effort === undefined ? { provider, model } : { provider, model, effort };
  const found = catalogModel(ref);
  return typeof found === "string" ? found : ref;
};

export const CatalogModelName = Schema.String.pipe(
  Schema.decodeTo(
    ModelRef,
    SchemaTransformation.transformEffect({
      decode: (text: string) => {
        const parsed = parseModelName(text);
        return typeof parsed === "string"
          ? Effect.fail(new SchemaIssue.InvalidValue({ message: parsed }))
          : Effect.succeed(parsed);
      },
      encode: (ref: ModelRef) => Effect.succeed(modelText(ref)),
    }),
  ),
);
