import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { Item } from "../api.ts";

// The items the box shows now, by the query they answered, for the run of the one the user picks. A Model
// holds only data, and an item's run is an Effect.
export class Holding extends Context.Service<
  Holding,
  Map<string, { readonly label: string; readonly item: Item }>
>()("pico/palette-ui/Holding") {}

export const holding = Layer.sync(Holding, () => new Map());
