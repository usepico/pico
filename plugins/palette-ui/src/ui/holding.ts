import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { Item } from "../api.ts";

export class Holding extends Context.Service<
  Holding,
  {
    readonly runs: Map<string, { readonly label: string; readonly item: Item }>;
    readonly silent: Set<string>;
  }
>()("pico/palette-ui/Holding") {}

export const holding = Layer.sync(Holding, () => ({ runs: new Map(), silent: new Set<string>() }));
