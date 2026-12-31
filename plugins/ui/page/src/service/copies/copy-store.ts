import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import type { Copies } from "@usepico/ui/client";
import { copiesOver, ordering, type Ordering } from "./copies.ts";
import { copiesLimit, deviceCopies } from "./device-copies.ts";

// The copies over the device database, in the rows of pico, the shell's key prefix, and a Copies for
// each plugin that only reaches that plugin's own.
export class CopyStore extends Context.Service<
  CopyStore,
  { readonly of: (plugin: string) => Context.Service.Shape<typeof Copies> }
>()("pico/ui-page/CopyStore") {
  static readonly layer = (pico: string, limit = copiesLimit) =>
    Layer.effect(
      CopyStore,
      Effect.gen(function* () {
        const tables = yield* deviceCopies(pico);
        const writing = yield* Semaphore.make(1);
        const orders = new Map<string, Ordering>();
        const orderOf = (plugin: string) => {
          const known = orders.get(plugin) ?? ordering();
          orders.set(plugin, known);
          return known;
        };
        return CopyStore.of({
          of: (plugin) => copiesOver(tables(plugin), writing, limit, orderOf(plugin)),
        });
      }),
    );
}
