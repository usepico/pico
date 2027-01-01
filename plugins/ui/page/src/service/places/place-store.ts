import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { TabPlace } from "@usepico/ui/client";
import { devicePlaces, placesPerTab } from "./device-places.ts";
import { Leaving } from "../leaving.ts";

export interface PlaceStoreShape {
  // The service for the root that a tab mounts to show the content, as identityOf names it. It is bound
  // when the root mounts, so a late keep of a root that another content replaced goes under the old content.
  readonly of: (tab: string, content: string) => Context.Service.Shape<typeof TabPlace>;
  // Removes the places of every tab that is not in live, also from the device. Called once, before any tab
  // is drawn, since a tab that is not in the restored layout may have its id given again.
  readonly keepOnly: (live: ReadonlyArray<string>) => Effect.Effect<void>;
  // Ends once each place kept so far was written, or failed to be.
  readonly written: Effect.Effect<void>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const keepsNothing: PlaceStoreShape = {
  of: () => ({ last: Effect.succeed(null), keep: () => Effect.void }),
  keepOnly: () => Effect.void,
  written: Effect.void,
};

// The places of each tab's contents over the device database, in the rows of pico, the shell's key prefix.
// A tab keeps the places of at most placesPerTab contents, the one kept longest ago going first. A shell
// that provides no store keeps nothing, which is what the phone needs while its pages get the same ids
// at each start.
export const PlaceStore = Context.Reference<PlaceStoreShape>("pico/ui-page/PlaceStore", {
  defaultValue: () => keepsNothing,
});

// Everyone reads the memory, which the rows follow, a scroll event at a time. The rows are written at most
// once in each throttle, and by Leaving as the page goes, for the waiting writes a reload loses.
export const PlacesLive = (pico: string, throttle: Duration.Input = "400 millis") =>
  Layer.effect(
    PlaceStore,
    Effect.gen(function* () {
      const table = yield* devicePlaces(pico);
      const leaving = yield* Leaving;
      const stored = yield* Effect.catch(table.all, (error) =>
        Effect.as(Effect.logWarning("the stored places could not be read", error), []),
      );
      const memory = new Map<string, Map<string, Schema.Json>>(
        stored.map(({ tab, places }) => [tab, new Map(places)]),
      );
      const versions = new Map<string, number>();
      const unwritten = new Set<string>();
      const placesOf = (tab: string) => [...(memory.get(tab) ?? [])];

      const wake = yield* Queue.sliding<void>(1);
      const writing = yield* Semaphore.make(1);
      const write = writing.withPermits(1)(
        Effect.suspend(() =>
          Effect.forEach(
            [...unwritten],
            (tab) => {
              const seen = versions.get(tab);
              return table.save(tab, placesOf(tab)).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    if (versions.get(tab) === seen) unwritten.delete(tab);
                  }),
                ),
                Effect.catchCause((cause) =>
                  Effect.logWarning("a place could not be stored", cause),
                ),
              );
            },
            { discard: true },
          ),
        ),
      );
      yield* Queue.take(wake).pipe(
        Effect.andThen(Effect.sleep(throttle)),
        Effect.andThen(write),
        Effect.forever,
        Effect.forkScoped,
      );
      yield* leaving.run(() => [...unwritten].map((tab) => table.save(tab, placesOf(tab))));

      const keep = (tab: string, content: string, place: Schema.Json) =>
        Effect.sync(() => {
          const places = memory.get(tab) ?? new Map<string, Schema.Json>();
          const unchanged =
            same(places.get(content), place) && [...places.keys()].at(-1) === content;
          places.delete(content);
          places.set(content, place);
          for (const [oldest] of places) {
            if (places.size <= placesPerTab) break;
            places.delete(oldest);
          }
          memory.set(tab, places);
          if (unchanged) return;
          versions.set(tab, (versions.get(tab) ?? 0) + 1);
          unwritten.add(tab);
          Queue.offerUnsafe(wake, undefined);
        });

      return {
        of: (tab, content) => ({
          last: Effect.sync(() => memory.get(tab)?.get(content) ?? null),
          keep: (place) => keep(tab, content, place),
        }),
        keepOnly: (live) =>
          Effect.suspend(() => {
            const kept = new Set(live);
            for (const tab of memory.keys()) {
              if (kept.has(tab)) continue;
              memory.delete(tab);
              unwritten.delete(tab);
            }
            return writing.withPermits(1)(table.keepOnly(live));
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("the places of closed tabs could not be removed", cause),
            ),
          ),
        written: write,
      };
    }),
  );
