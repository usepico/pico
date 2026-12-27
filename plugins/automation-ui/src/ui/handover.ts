import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

// The payload that Start again hands to the page of the automation, for its form. A page takes it once, so that
// a later reload or a second open of the page does not bring it back. Every page of the automation that is
// open is asked, and the first to take it has it.
export class Handover extends Context.Service<
  Handover,
  {
    readonly give: (automation: string, payload: Schema.Json) => Effect.Effect<void>;
    readonly taken: (automation: string) => Stream.Stream<Schema.Json>;
  }
>()("pico/automation-ui/Handover") {}

export const handover = Layer.effect(
  Handover,
  Effect.gen(function* () {
    const waiting = new Map<string, Schema.Json>();
    const given = yield* PubSub.unbounded<string>();
    const take = (automation: string) => {
      const payload = waiting.get(automation);
      waiting.delete(automation);
      return Option.fromNullishOr(payload);
    };
    return {
      give: (automation, payload) =>
        Effect.suspend(() => {
          waiting.set(automation, payload);
          return PubSub.publish(given, automation);
        }),
      taken: (automation) =>
        Stream.merge(Stream.make(automation), Stream.fromPubSub(given)).pipe(
          Stream.filter((each) => each === automation),
          Stream.filterMap((each) =>
            Option.match(take(each), { onNone: () => Result.failVoid, onSome: Result.succeed }),
          ),
        ),
    };
  }),
);
