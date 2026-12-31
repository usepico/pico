import * as Schema from "effect/Schema";
import { Source } from "../api.ts";
import { Answered, Why } from "./message.ts";
import type * as State from "./state.ts";

export const Hover = Schema.Literals(["untouched", "moving", "resting"]);

export const Model = Schema.Struct({
  open: Schema.Boolean,
  query: Schema.String,
  search: Schema.Int,
  pin: Schema.Int,
  chosen: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String })),
  hover: Hover,
  why: Why,
  searchSources: Schema.Array(Source),
  newTabSources: Schema.Array(Source),
  answers: Schema.Record(
    Schema.String,
    Schema.Struct({ search: Schema.Int, seq: Schema.Int, answer: Answered }),
  ),
  waited: Schema.Boolean,
  picked: Schema.NullOr(Schema.Struct({ type: Schema.String, id: Schema.String, seq: Schema.Int })),
  notice: Schema.NullOr(Schema.String),
  notices: Schema.Int,
});

export const initial = (): typeof Model.Type => ({
  open: false,
  query: "",
  search: 0,
  pin: 0,
  chosen: null,
  hover: "untouched",
  why: { _tag: "Search" },
  searchSources: [],
  newTabSources: [],
  answers: {},
  waited: false,
  picked: null,
  notice: null,
  notices: 0,
});

export const fieldsOf = (next: State.Core) => ({
  query: next.query,
  search: next.search,
  pin: next.pin,
  chosen: next.chosen,
  hover: next.hover,
  answers: next.answers,
  waited: next.waited,
  picked: next.picked,
});

export const sync = <Step, Model extends State.Core>(
  $: { readonly model: Model; readonly evolve: (fields: ReturnType<typeof fieldsOf>) => Step },
  next: State.Core,
) => (next === $.model ? $.model : $.evolve(fieldsOf(next)));
