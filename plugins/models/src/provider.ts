import * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";

const Model = Schema.Struct({
  model: Schema.String,
  name: Schema.String.annotate({ description: "The model's name as people read it" }),
  contextWindow: Schema.NullOr(Schema.Finite).annotate({
    description: "Tokens one request may hold; null when the provider does not say",
  }),
  efforts: Schema.Array(Schema.String).annotate({
    description: "The efforts a model ref may name; empty when the model takes none",
  }),
});

export const Provider = Schema.Struct({
  provider: Schema.String,
  ready: Schema.Boolean.annotate({
    description:
      "Whether the provider has the credential a reply needs, true when it needs none. Work it out on each run, without a network request. It does not promise that the account may use each model.",
  }),
  reply: ActionName,
  models: Schema.Array(Model),
});
export type Provider = typeof Provider.Type;

export const ListedModel = Schema.Struct({
  provider: Provider.fields.provider,
  ...Model.fields,
});
export type ListedModel = typeof ListedModel.Type;
