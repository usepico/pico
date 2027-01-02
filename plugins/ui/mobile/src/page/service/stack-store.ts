import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Tab } from "@usepico/ui-page/tab";

export interface Page {
  readonly id: string;
  readonly tab: Tab;
}

export const idPattern = /^page-([1-9]\d{0,14})$/u;

const SavedPage = Schema.Struct({
  id: Schema.String.check(Schema.makeFilter((id: string) => idPattern.test(id))),
  tab: Tab,
});

// Page ids are unique, or two pages would share one element and one place.
const Saved = Schema.fromJsonString(
  Schema.Array(SavedPage).check(
    Schema.makeFilter((pages) => new Set(pages.map(({ id }) => id)).size === pages.length),
  ),
);

const stackKey = "pico/ui/stack";

// The pages above home with their ids, the one in view last, kept in the device database as one value for
// each pico home. Only the latest stack is written.
export class StackStore extends Context.Service<
  StackStore,
  {
    // saved is false when nothing was ever saved: a host that was just paired.
    readonly load: Effect.Effect<{ readonly pages: ReadonlyArray<Page>; readonly saved: boolean }>;
    readonly save: (pages: ReadonlyArray<Page>) => void;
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
          readonly pages: ReadonlyArray<Page>;
          readonly n: number;
        }>(1);
        let saved = 0;
        const done = yield* SubscriptionRef.make(0);
        const write = (pages: ReadonlyArray<Page>) =>
          Schema.encodeEffect(Saved)(pages).pipe(
            Effect.flatMap((json) => store.set(stackKey, json)),
            Effect.catchCause((cause) => Effect.logWarning("the pages could not be saved", cause)),
          );
        yield* Effect.forkScoped(
          Effect.forever(
            Effect.flatMap(Queue.take(latest), ({ pages, n }) =>
              Effect.andThen(write(pages), SubscriptionRef.set(done, n)),
            ),
          ),
        );
        return StackStore.of({
          load: store.get(stackKey).pipe(
            Effect.flatMap((json) =>
              json === undefined
                ? Effect.succeed({ pages: [], saved: false })
                : Effect.map(Schema.decodeEffect(Saved)(json), (pages) => ({ pages, saved: true })),
            ),
            Effect.catchCause((cause) =>
              Effect.as(
                Effect.logWarning("the stored pages could not be read; starting at home", cause),
                { pages: [], saved: true },
              ),
            ),
          ),
          save: (pages) => {
            saved += 1;
            Queue.offerUnsafe(latest, { pages, n: saved });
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
