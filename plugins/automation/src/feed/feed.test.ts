import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { nth, world } from "../../test/pico.ts";

interface Item {
  readonly id: string;
  readonly status: string;
  readonly label: string | null;
  readonly errorLine: string | null;
  readonly ended: number | null;
  readonly parent: string | null;
}

const asItems = (items: Array<Schema.Json>) => items as unknown as Array<ReadonlyArray<Item>>;

describe("pico/automation/watch", () => {
  it.effect(
    "gives the list at first, then a new list with the label, running and ended, and none that equals the one before it",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, waitFor } = yield* world();
        const { reader, start, hold, release, until } = yield* pico();
        yield* hold("run-tests");
        const watch = yield* reader("pico/automation/watch", {});
        yield* waitFor(() => watch.items.length === 1);
        expect(watch.items).toEqual([[]]);
        yield* start(nth(1), "acme/tests/run", { sha: "a" });
        yield* until("run-tests a starts");
        yield* waitFor(() => watch.items.length === 2);
        yield* release("run-tests");
        yield* waitFor(() => watch.items.length === 3);
        yield* quiet;
        const lists = asItems(watch.items);
        expect(lists.map((list) => list.map(({ id, status }) => `${id} ${status}`))).toEqual([
          [],
          [`${nth(1)} running`],
          [`${nth(1)} succeeded`],
        ]);
        expect(lists[1]?.[0]).toMatchObject({ label: "commit a", ended: null, errorLine: null });
        expect(lists[2]?.[0]?.ended).toBeTypeOf("number");
        yield* watch.close;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists the executions of one automation only, and still lists old ones when none is registered",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { start, ended } = yield* its.pico();
            yield* start(nth(1), "acme/tests/run", { sha: "a" });
            yield* start(nth(2), "acme/ci/deploy", { name: "web" });
            yield* ended(nth(1));
            yield* ended(nth(2));
          }),
        );
        const { reader } = yield* its.pico({ off: ["tests", "ci"] });
        const all = yield* reader("pico/automation/watch", {});
        const some = yield* reader("pico/automation/watch", { automation: "acme/ci/deploy" });
        const overview = yield* reader("pico/automation/overview", {});
        yield* its.waitFor(
          () => all.items.length > 0 && some.items.length > 0 && overview.items.length > 0,
        );
        expect(asItems(all.items).map((list) => list.map(({ id }) => id))).toEqual([
          [nth(2), nth(1)],
        ]);
        expect(asItems(some.items).map((list) => list.map(({ id }) => id))).toEqual([[nth(2)]]);
        expect(overview.items).toEqual([[]]);
        yield* its.quiet;
        expect(overview.items).toEqual([[]]);
        expect(overview.isOpen()).toBe(true);
      }).pipe(Effect.scoped),
  );
});
