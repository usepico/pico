import { describe, expect, it } from "@effect/vitest";
import { Orientation } from "dockview";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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

type Launch = Parameters<typeof LayoutStore.layer>[0];

const homeA = { _tag: "Home", serverDir: "/home/a/server" } as const;
const homeB = { _tag: "Home", serverDir: "/home/b/server" } as const;

type Writes = { next: "hold" | "fail" | "save"; readonly held: Array<Deferred.Deferred<void>> };

// The window's layout store for a home, over a device database whose writes do what the test says
// next: a held write ends when the test releases it.
const deviceStore = (writes: Writes, home: Launch = homeA) =>
  LayoutStore.layer(home).pipe(
    Layer.provideMerge(
      Layer.effect(
        KeyValueStore.KeyValueStore,
        Effect.gen(function* () {
          const store = yield* KeyValueStore.KeyValueStore;
          return KeyValueStore.KeyValueStore.of({
            ...store,
            set: (key, value) =>
              writes.next === "hold"
                ? Effect.flatMap(Deferred.make<void>(), (held) => {
                    writes.held.push(held);
                    return Effect.andThen(Deferred.await(held), store.set(key, value));
                  })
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
      ),
    ),
  );

const release = (writes: Writes) =>
  Effect.suspend(() => {
    const held = writes.held.shift();
    return held === undefined ? Effect.die("no write is held") : Deferred.succeed(held, undefined);
  });

const written = () => Effect.andThen(askedBeforeClose(), Effect.void);

describe("the window's layout store", () => {
  it.effect(
    "answers the main process once the last layout it was given has been written or has failed to be, and not while its write is pending",
    () =>
      Effect.gen(function* () {
        const writes: Writes = { next: "save", held: [] };
        yield* Effect.gen(function* () {
          const layout = yield* LayoutStore;
          expect(yield* askedBeforeClose()).toBe(true);

          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(true);
          expect(
            yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
              store.get(`${homeA.serverDir}/pico/ui/layout`),
            ),
          ).toBeDefined();

          writes.next = "fail";
          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(true);

          writes.next = "hold";
          layout.save(saved);
          expect(yield* askedBeforeClose()).toBe(false);
        }).pipe(Effect.provide(deviceStore(writes).pipe(Layer.provide(KeyValueStore.layerMemory))));
        expect(Reflect.has(globalThis, layoutWritten)).toBe(false);
      }),
  );

  it.effect(
    "answers a close that waits on one write only once a layout given while it waits is written too",
    () =>
      Effect.gen(function* () {
        const writes: Writes = { next: "hold", held: [] };
        yield* Effect.gen(function* () {
          const layout = yield* LayoutStore;
          layout.save(saved);
          yield* Effect.yieldNow;
          const answered = { yet: false };
          const answer = Reflect.get(globalThis, layoutWritten) as () => Promise<void>;
          void answer().then(() => {
            answered.yet = true;
          });
          yield* written();
          expect(answered.yet).toBe(false);

          layout.save({ ...saved, spaces: [{ ...saved.spaces[0], title: "Space 2" }] });
          yield* release(writes);
          yield* written();
          expect(answered.yet).toBe(false);

          yield* release(writes);
          yield* written();
          expect(answered.yet).toBe(true);
        }).pipe(Effect.provide(deviceStore(writes).pipe(Layer.provide(KeyValueStore.layerMemory))));
      }),
  );

  it.effect("keeps each home's layout apart in one device store", () =>
    Effect.gen(function* () {
      const writes: Writes = { next: "save", held: [] };
      const shared = yield* Layer.build(KeyValueStore.layerMemory);
      const inHome = (home: Launch) =>
        Effect.provide(deviceStore(writes, home).pipe(Layer.provide(Layer.succeedContext(shared))));
      yield* Effect.gen(function* () {
        (yield* LayoutStore).save(saved);
        yield* written();
      }).pipe(inHome(homeA));
      expect(
        yield* Effect.flatMap(LayoutStore, (store) => store.load).pipe(inHome(homeB)),
      ).toStrictEqual(Option.none());
      expect(
        yield* Effect.flatMap(LayoutStore, (store) => store.load).pipe(inHome(homeA)),
      ).toStrictEqual(Option.some(saved));
    }).pipe(Effect.scoped),
  );
});
