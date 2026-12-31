import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Tab } from "@usepico/ui-page/tab";

const Saved = Schema.fromJsonString(Schema.Array(Tab));

const stackKey = "pico/ui/stack";

// The pages above home, the one in view last, kept in the device database as one value for each pico
// home. Only the latest stack is written.
export class StackStore extends Context.Service<
  StackStore,
  {
    // saved is false when nothing was ever saved: a host that was just paired.
    readonly load: Effect.Effect<{ readonly tabs: ReadonlyArray<Tab>; readonly saved: boolean }>;
    readonly save: (tabs: ReadonlyArray<Tab>) => void;
    // Ends once the latest tabs given to save are written, or failed to be.
    readonly written: Effect.Effect<void>;
  }
>()("pico/ui-mobile/StackStore") {
  static readonly layer = (keyPrefix: string) =>
    Layer.effect(
      StackStore,
      Effect.gen(function* () {
        const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, keyPrefix);
        const latest = yield* Queue.sliding<{
          readonly tabs: ReadonlyArray<Tab>;
          readonly n: number;
        }>(1);
        let saved = 0;
        const done = yield* SubscriptionRef.make(0);
        const write = (tabs: ReadonlyArray<Tab>) =>
          Schema.encodeEffect(Saved)(tabs).pipe(
            Effect.flatMap((json) => store.set(stackKey, json)),
            Effect.catchCause((cause) => Effect.logWarning("the pages could not be saved", cause)),
          );
        yield* Effect.forkScoped(
          Effect.forever(
            Effect.flatMap(Queue.take(latest), ({ tabs, n }) =>
              Effect.andThen(write(tabs), SubscriptionRef.set(done, n)),
            ),
          ),
        );
        return StackStore.of({
          load: store.get(stackKey).pipe(
            Effect.flatMap((json) =>
              json === undefined
                ? Effect.succeed({ tabs: [], saved: false })
                : Effect.map(Schema.decodeEffect(Saved)(json), (tabs) => ({ tabs, saved: true })),
            ),
            Effect.catchCause((cause) =>
              Effect.as(
                Effect.logWarning("the stored pages could not be read; starting at home", cause),
                { tabs: [], saved: true },
              ),
            ),
          ),
          save: (tabs) => {
            saved += 1;
            Queue.offerUnsafe(latest, { tabs, n: saved });
          },
          written: Effect.suspend(() => {
            const wanted = saved;
            return SubscriptionRef.changes(done).pipe(
              Stream.filter((n) => n >= wanted),
              Stream.take(1),
              Stream.runDrain,
            );
          }),
        });
      }),
    );
}
