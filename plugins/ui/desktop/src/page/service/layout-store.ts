import type { SerializedDockview } from "dockview";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { homeKeys, type Launch, layoutWritten } from "../../launch.ts";

// What a tab shows: a Feature by name, with props its implementation's schema decodes.
export const Tab = Schema.Struct({ feature: Schema.String, props: Schema.Unknown });
export type Tab = typeof Tab.Type;

// dockview checks the rest of a layout when it loads one and throws on what it cannot use.
const Dock = Schema.declare(
  (u): u is SerializedDockview =>
    Predicate.hasProperty(u, "grid") &&
    Predicate.isObject(u.grid) &&
    Predicate.hasProperty(u, "panels") &&
    Predicate.isObject(u.panels),
);

export const Saved = Schema.Struct({
  current: Schema.String,
  spaces: Schema.NonEmptyArray(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      dock: Dock,
      recent: Schema.Array(Schema.String),
    }),
  ),
}).check(Schema.makeFilter(({ current, spaces }) => spaces.some((space) => space.id === current)));
export type Saved = typeof Saved.Type;

const SavedJson = Schema.fromJsonString(Saved);

const layoutKey = "pico/ui/layout";

// The window's Spaces, Panels and tabs, kept in the device database as one value for each home, so a
// tab moved from one Space to another is written in one step. Only the latest layout is written.
export class LayoutStore extends Context.Service<
  LayoutStore,
  {
    readonly load: Effect.Effect<Option.Option<Saved>>;
    readonly save: (saved: Saved) => void;
  }
>()("pico/ui-desktop/LayoutStore") {
  static readonly layer = (launch: Launch) =>
    Layer.effect(
      LayoutStore,
      Effect.gen(function* () {
        const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, homeKeys(launch));
        const latest = yield* Queue.sliding<{ readonly saved: Saved; readonly version: number }>(1);
        const lastEnded = yield* SubscriptionRef.make(0);
        let offered = 0;
        const write = ({ saved, version }: { readonly saved: Saved; readonly version: number }) =>
          Schema.encodeEffect(SavedJson)(saved).pipe(
            Effect.flatMap((json) => store.set(layoutKey, json)),
            Effect.catchCause((cause) => Effect.logWarning("the layout could not be saved", cause)),
            Effect.andThen(SubscriptionRef.set(lastEnded, version)),
          );
        yield* Effect.forkScoped(Effect.forever(Effect.flatMap(Queue.take(latest), write)));
        const offeredEnded = SubscriptionRef.changes(lastEnded).pipe(
          Stream.takeUntil((ended) => ended >= offered),
          Stream.runDrain,
        );
        yield* Effect.acquireRelease(
          Effect.map(Effect.context(), (services) =>
            Object.assign(globalThis, {
              [layoutWritten]: () => Effect.runPromiseWith(services)(offeredEnded),
            }),
          ),
          () => Effect.sync(() => Reflect.deleteProperty(globalThis, layoutWritten)),
        );
        return LayoutStore.of({
          load: store.get(layoutKey).pipe(
            Effect.flatMap((json) =>
              json === undefined
                ? Effect.succeedNone
                : Effect.asSome(Schema.decodeEffect(SavedJson)(json)),
            ),
            Effect.catchCause((cause) =>
              Effect.as(
                Effect.logWarning("the stored layout could not be read; starting afresh", cause),
                Option.none(),
              ),
            ),
          ),
          save: (saved) => {
            offered += 1;
            Queue.offerUnsafe(latest, { saved, version: offered });
          },
        });
      }),
    );
}
