import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { nth, world } from "../test/pico.ts";

// Refuses each message Effect saves, so an execution gets no further than pico/automation's record.
const refuse =
  "CREATE TRIGGER full BEFORE INSERT ON cluster_messages BEGIN SELECT RAISE(ABORT, 'disk full'); END";
const accept = "DROP TRIGGER full";

describe("an execution that Effect could not save", () => {
  it.effect("runs once it can", () =>
    Effect.gen(function* () {
      const { pico, sql, quiet } = yield* world();
      const { start, execution, ended } = yield* pico();
      yield* sql(refuse);
      const answer = yield* start(nth(1), "acme/ci/beside", { name: "a" });
      yield* quiet;
      const before = yield* execution(nth(1));
      yield* sql(accept);
      expect(answer).toEqual({ _tag: "Started" });
      expect(before).toMatchObject({ status: "running", steps: [] });
      expect(yield* ended(nth(1))).toMatchObject({
        status: "succeeded",
        steps: [{ name: "lint", status: "succeeded" }],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("ends interrupted without a step or a child when it was interrupted by then", () =>
    Effect.gen(function* () {
      const { pico, sql } = yield* world();
      const { start, interrupt, ended, list, did } = yield* pico();
      yield* sql(refuse);
      yield* start(nth(1), "acme/ci/scatter", { name: "a" });
      yield* start(nth(2), "acme/ci/release", { name: "a" });
      yield* interrupt(nth(1));
      yield* interrupt(nth(2));
      yield* sql(accept);
      expect(yield* ended(nth(1))).toMatchObject({ status: "interrupted", steps: [] });
      expect(yield* ended(nth(2))).toMatchObject({ status: "interrupted", steps: [] });
      expect((yield* list({})).map(({ id }) => id).toSorted()).toEqual([nth(1), nth(2)]);
      expect(yield* did).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("an execution found running when pico starts", () => {
  it.effect("fails when its payload no longer matches the automation", () =>
    Effect.gen(function* () {
      const { pico, sql } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, until } = yield* pico();
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/check", { repo: "pico" });
        yield* until("run-tests head-of-pico starts");
      }).pipe(Effect.scoped);
      yield* sql(`UPDATE executions SET payload = '{}' WHERE id = '${nth(1)}'`);
      const end = yield* (yield* pico()).ended(nth(1));
      expect(end.status).toBe("failed");
      expect(end.error).toContain('["repo"]');
    }).pipe(Effect.scoped),
  );
});
