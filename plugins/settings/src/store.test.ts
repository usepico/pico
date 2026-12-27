import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import { openStore } from "@usepico/settings/testing";

// A fiber yields to others after 2048 operations, and that is the only place another fiber can
// interrupt a save, which runs in one go otherwise. Running a different number of operations before
// each save moves that place through the save, so some sizes cut it between the commit and the wake.
const operations = (count: number) =>
  Effect.forEach(Array.from({ length: count }), () => Effect.void, { discard: true });

describe("save", () => {
  it.effect("tells every watcher about a value that is committed, wherever the save is cut", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore(yield* tempDir);
        const read = Effect.map(store.all, (stored) => stored.get("acme/notes/n") ?? "none");
        const seen = yield* Ref.make("none");
        const watching = yield* store.watched(read);
        yield* Effect.forkScoped(Stream.runForEach(watching, (value) => Ref.set(seen, value)));
        for (let before = 1800; before < 2300; before++) {
          const saving = yield* Effect.forkChild(
            Effect.andThen(
              operations(before),
              store.save(new Map([["acme/notes/n", `${before}`]]), []),
            ),
          );
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(saving);
          const committed = yield* read;
          for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
          expect(yield* Ref.get(seen)).toBe(committed);
        }
      }),
    ),
  );
});
