import * as Schema from "effect/Schema";

const Out = Schema.Struct({ type: Schema.tag("out"), text: Schema.String });

const Beat = Schema.Struct({ type: Schema.tag("beat") });

export const CallRequest = Schema.Struct({
  type: Schema.tag("call"),
  id: Schema.Int,
  name: Schema.String,
  input: Schema.Json,
});

export const SearchRequest = Schema.Struct({
  type: Schema.tag("search"),
  id: Schema.Int,
  query: Schema.String,
});

const Done = Schema.Struct({
  type: Schema.tag("done"),
  cell: Schema.Int,
  ok: Schema.Boolean,
  value: Schema.optionalKey(Schema.String),
  cut: Schema.optionalKey(Schema.Int),
  error: Schema.optionalKey(Schema.String),
  names: Schema.Array(Schema.String),
});

export const FromKernel = Schema.Union([Out, Beat, CallRequest, SearchRequest, Done]);
export type FromKernel = typeof FromKernel.Type;
export type Request = typeof CallRequest.Type | typeof SearchRequest.Type;

export type Reply =
  | { readonly ok: true; readonly value: Schema.Json }
  | { readonly ok: false; readonly error: string };

export type ToKernel =
  | { readonly type: "cell"; readonly cell: number; readonly code: string }
  | ({ readonly type: "reply"; readonly id: number } & Reply);
