import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { nth, world } from "../../test/pico.ts";

interface Line {
  readonly seq: number;
  readonly text: string;
}

const batches = (items: Array<Schema.Json>) => items as unknown as Array<ReadonlyArray<Line>>;
const given = (reader: { readonly items: Array<Schema.Json> }) => batches(reader.items).flat();

describe("pico/automation/tail", () => {
  it.effect(
    "gives each line once and in order, from the first line or from after a seq, and none is empty",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, waitFor } = yield* world();
        const { reader, start, ended, linesOf } = yield* pico();
        const tail = yield* reader("pico/automation/tail", { execution: nth(1) });
        yield* quiet;
        expect(tail.items).toEqual([]);
        yield* start(nth(1), "acme/ci/flood", { lines: 30 });
        yield* ended(nth(1));
        yield* waitFor(() => given(tail).length >= 30);
        yield* quiet;
        const lines = given(tail);
        expect(lines.map(({ text }) => text)).toEqual(
          Array.from({ length: 30 }, (_, n) => `line ${n + 1}`),
        );
        expect(batches(tail.items).every((batch) => batch.length > 0)).toBe(true);
        expect(lines.map(({ seq }) => seq)).toEqual(
          lines.map(({ seq }) => seq).toSorted((a, b) => a - b),
        );
        expect(new Set(lines.map(({ seq }) => seq)).size).toBe(30);
        const read = (yield* linesOf(nth(1), { limit: 100 })).lines;
        expect(lines.map(({ seq }) => seq)).toEqual(read.map(({ seq }) => seq));
        const held = lines[19]?.seq ?? 0;
        const again = yield* reader("pico/automation/tail", { execution: nth(1), after: held });
        yield* waitFor(() => given(again).length >= 10);
        yield* quiet;
        expect(given(again).map(({ text }) => text)).toEqual(
          Array.from({ length: 10 }, (_, n) => `line ${n + 21}`),
        );
        yield* tail.close;
        yield* again.close;
      }).pipe(Effect.scoped),
  );

  it.effect("pages at most 1000 lines in one item and drops none", () =>
    Effect.gen(function* () {
      const { pico, quiet, waitFor } = yield* world();
      const { reader, start, ended } = yield* pico();
      yield* start(nth(1), "acme/ci/flood", { lines: 2_500 });
      yield* ended(nth(1));
      const tail = yield* reader("pico/automation/tail", { execution: nth(1) });
      yield* waitFor(() => given(tail).length >= 2_500);
      yield* quiet;
      yield* quiet;
      expect(batches(tail.items).map((batch) => batch.length)).toEqual([1_000, 1_000, 500]);
      expect(new Set(given(tail).map(({ seq }) => seq)).size).toBe(2_500);
      yield* tail.close;
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives no line, without failing, for an id that no execution has, and its lines once one starts",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, waitFor } = yield* world();
        const { reader, start } = yield* pico();
        const tail = yield* reader("pico/automation/tail", { execution: nth(9) });
        yield* quiet;
        expect(tail.items).toEqual([]);
        yield* start(nth(9), "acme/ci/flood", { lines: 2 });
        yield* waitFor(() => given(tail).length >= 2);
        yield* quiet;
        expect(given(tail).map(({ text }) => text)).toEqual(["line 1", "line 2"]);
        yield* tail.close;
      }).pipe(Effect.scoped),
  );
});
