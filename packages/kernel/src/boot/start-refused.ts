import * as Schema from "effect/Schema";
import { StartProblem } from "@usepico/kernel-api";

export class StartRefused extends Schema.TaggedError<
  StartRefused,
  { readonly brand: unique symbol }
>()("StartRefused", { problems: Schema.Array(StartProblem) }) {}
