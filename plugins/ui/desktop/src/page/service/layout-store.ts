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
import { PlaceStore } from "@usepico/ui-page/front-end";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";

// dockview checks the rest of a layout when it loads one and throws on what it cannot use.
const Dock = Schema.declare(
  (u): u is SerializedDockview =>
    Predicate.hasProperty(u, "grid") &&
    Predicate.isObject(u.grid) &&
    Predicate.hasProperty(u, "panels") &&
    Predicate.isObject(u.panels),
);

// What a Panel's row or column keeps it within, and the part of that row's width or column's height it
// asks for, which dockview does not save with its layout.
export const Limits = Schema.Struct({
  widthShare: Schema.optionalKey(Schema.Finite),
  heightShare: Schema.optionalKey(Schema.Finite),
  minimumWidth: Schema.optionalKey(Schema.Finite),
  maximumWidth: Schema.optionalKey(Schema.Finite),
  minimumHeight: Schema.optionalKey(Schema.Finite),
  maximumHeight: Schema.optionalKey(Schema.Finite),
});
export type Limits = typeof Limits.Type;

export const Saved = Schema.Struct({
  current: Schema.String,
  spaces: Schema.NonEmptyArray(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      dock: Dock,
      recent: Schema.Array(Schema.String),
      // A Space made blank, which shows the layouts to start from until something opens in it.
      blank: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
      limits: Schema.Record(Schema.String, Limits).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed({})),
      ),
    }),
  ),
}).check(Schema.makeFilter(({ current, spaces }) => spaces.some((space) => space.id === current)));
export type Saved = typeof Saved.Type;

// Ids of Spaces, Panels and tabs, never reused, so a closed tab's content cannot come back under a new tab
// and an old request for a closed Panel cannot reach a new one.
// after(saved) goes on past the highest number that a saved layout uses.
export const makeIds = () => {
  let made = 0;
  return {
    next: (kind: "space" | "panel" | "tab") => {
      made += 1;
      return `${kind}-${made}`;
    },
    after: (saved: Saved) => {
      made = Math.max(
        0,
        ...saved.spaces
          .flatMap(({ id, dock }) => [id, ...Object.keys(dock.panels), ...groupIds(dock.grid.root)])
          .map((id) => Number(/-(\d+)$/u.exec(id)?.[1] ?? 0)),
      );
    },
  };
};

const groupIds = (node: unknown): ReadonlyArray<string> =>
  Predicate.hasProperty(node, "data") && Array.isArray(node.data)
    ? node.data.flatMap(groupIds)
    : Predicate.hasProperty(node, "data") &&
        Predicate.hasProperty(node.data, "id") &&
        typeof node.data.id === "string"
      ? [node.data.id]
      : [];

const SavedJson = Schema.fromJsonString(Saved);

const layoutKey = "pico/ui/layout";

// The window's Spaces, Panels and tabs, kept in the device database as one value for each home, so a
// tab moved from one Space to another is written in one step. Only the latest layout is written.
export class LayoutStore extends Context.Service<
  LayoutStore,
  {
    readonly load: Effect.Effect<Option.Option<Saved>>;
    readonly save: (saved: Saved) => void;
    // Ends once the last layout given to save has been written, or has failed to be.
    readonly written: Effect.Effect<void>;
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
        const written = SubscriptionRef.changes(lastEnded).pipe(
          Stream.takeUntil((ended) => ended >= offered),
          Stream.runDrain,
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
          written,
        });
      }),
    );
}

// The layout saved last, after the places of every tab that it does not hold are removed and before any tab
// is drawn: a tab that was closed has its id given again after a restart.
export const loadedLayout = (store: Context.Service.Shape<typeof LayoutStore>) =>
  Effect.gen(function* () {
    const stored = yield* store.load;
    const places = yield* PlaceStore;
    yield* places.keepOnly(
      Option.isNone(stored)
        ? []
        : stored.value.spaces.flatMap(({ dock }) => Object.keys(dock.panels)),
    );
    return stored;
  });
