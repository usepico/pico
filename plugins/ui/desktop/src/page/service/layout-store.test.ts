import { describe, expect, it } from "@effect/vitest";
import { Orientation } from "dockview";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { LayoutStore, layoutWritten, type Saved } from "@usepico/ui-desktop/front-end";

const saved: Saved = {
  current: "space-1",
  spaces: [
    {
      id: "space-1",
      title: "Space 1",
      dock: {
        grid: {
          root: { type: "branch", data: [], size: 100 },
          width: 100,
          height: 100,
          orientation: Orientation.HORIZONTAL,
        },
        panels: {},
      },
      recent: [],
    },
  ],
};

// What the main process sees when it asks the page before closing the window.
const askedBeforeClose = () =>
  Effect.promise(async () => {
    const answer = Reflect.get(globalThis, layoutWritten);
    if (typeof answer !== "function") throw new Error(`the page has no ${layoutWritten}`);
    const answered = { yet: false };
    void Promise.resolve(answer()).then(() => {
      answered.yet = true;
    });
    for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    return answered.yet;
  });

// A device database whose writes do what the test says next.
const deviceStore = (writes: { next: "hold" | "fail" | "save" }) =>
  LayoutStore.layer.pipe(
    Layer.provideMerge(
      Layer.effect(
        KeyValueStore.KeyValueStore,
        Effect.gen(function* () {
          const store = yield* KeyValueStore.KeyValueStore;
          return KeyValueStore.KeyValueStore.of({
            ...store,
            set: (key, value) =>
              writes.next === "hold"
                ? Effect.never
                : writes.next === "fail"
                  ? Effect.fail(
                      new KeyValueStore.KeyValueStoreError({
                        message: "disk full",
                        method: "set",
                        key,
                      }),
                    )
                  : store.set(key, value),
          });
        }),
      ).pipe(Layer.provide(KeyValueStore.layerMemory)),
    ),
  );

describe("the window's layout store", () => {
  it.effect(
    "answers the main process once the last layout it was given has been written or has failed to be, and not while its write is pending",
    () =>
      Effect.gen(function* () {
        const writes = { next: "save" as "hold" | "fail" | "save" };
        yield* Effect.gen(function* () {
          const layout = yield* LayoutStore;
          expect(yield* askedBeforeClose()).toBe(true);

          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(true);
          expect(
            yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
              store.get("pico/ui/layout"),
            ),
          ).toBeDefined();

          writes.next = "fail";
          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(true);

          writes.next = "hold";
          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(false);
        }).pipe(Effect.provide(deviceStore(writes)));
        expect(Reflect.has(globalThis, layoutWritten)).toBe(false);
      }),
  );
});
