import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { Item } from "../api.ts";

export class Holding extends Context.Service<
  Holding,
  {
    readonly runs: Map<string, { readonly label: string; readonly item: Item }>;
    readonly silent: Set<string>;
    readonly answer: () => number;
  }
>()("pico/palette-ui/Holding") {}

export const holding = Layer.sync(Holding, () => {
  let answers = 0;
  return { runs: new Map(), silent: new Set<string>(), answer: () => ++answers };
});
