import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { Item } from "../api.ts";

export class Holding extends Context.Service<
  Holding,
  Map<string, { readonly label: string; readonly item: Item }>
>()("pico/palette-ui/Holding") {}

export const holding = Layer.sync(Holding, () => new Map());
