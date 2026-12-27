import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

// The payload that Start again hands to the page it opens, for its form. The page is told the id that give
// returns in its props, so a page of the same automation in another Space takes nothing, and a page that
// opens again from its saved props finds the payload already taken.
export class Handover extends Context.Service<
  Handover,
  {
    readonly give: (payload: Schema.Json) => Effect.Effect<string>;
    readonly taken: (id: string) => Stream.Stream<Schema.Json>;
  }
>()("pico/automation-ui/Handover") {}

export const handover = Layer.sync(Handover, () => {
  const waiting = new Map<string, Schema.Json>();
  return {
    give: (payload) =>
      Effect.map(Random.nextIntBetween(0, Number.MAX_SAFE_INTEGER), (number) => {
        const id = number.toString(36);
        waiting.set(id, payload);
        return id;
      }),
    taken: (id) =>
      Stream.suspend(() => {
        const payload = Option.fromNullishOr(waiting.get(id));
        waiting.delete(id);
        return Stream.fromIterable(Option.toArray(payload));
      }),
  };
});
