import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { type Line, logged } from "../test/logged.ts";
import { ownProcess, started } from "../test/own-process.ts";
import { nth, sqlIn, tempDir, world } from "../test/pico.ts";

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

// Each refuses one kind of write.
const outages = {
  "a result in Effect's tables": "INSERT ON cluster_replies",
  "the start of a step": "INSERT ON steps",
  "the end of a step": "UPDATE ON steps",
  "a child": "INSERT ON executions",
  "its end": "UPDATE ON executions",
};

const refuseTo = (writes: string) =>
  `CREATE TRIGGER full BEFORE ${writes} BEGIN SELECT RAISE(ABORT, 'disk full'); END`;

const warned = (lines: ReadonlyArray<Line>) => lines.some(({ level }) => level === "Warn");

describe("an execution that could not be saved for a moment", () => {
  for (const [what, writes] of Object.entries(outages))
    it.effect(`goes on once it can save ${what}, and warns once`, () =>
      Effect.gen(function* () {
        const { pico, sql, quiet, now, moveTo } = yield* world();
        const { value, lines } = yield* logged(pico());
        const { start, hold, release, until, execution } = value;
        yield* hold("pack");
        yield* start(nth(1), "acme/ci/relay", { name: "a" });
        yield* until("pack starts");
        yield* sql(refuseTo(writes));
        yield* release("pack");
        yield* quiet;
        yield* moveTo(now() + 60_000);
        yield* Effect.repeat(quiet, { until: () => warned(lines) });
        const before = yield* execution(nth(1));
        yield* sql(accept);
        yield* moveTo(now() + 1000);
        const after = yield* Effect.repeat(
          Effect.andThen(
            Effect.suspend(() => moveTo(now() + 60_000)),
            execution(nth(1)),
          ),
          { until: ({ ended }) => ended !== null },
        );
        expect(before.status).toBe("running");
        const waiting = lines.filter(({ text }) => text.includes("database"));
        expect(waiting.map(({ level }) => level)).toContain("Warn");
        expect(new Set(waiting.map(({ execution }) => execution)).size).toBe(waiting.length);
        expect(after).toMatchObject({ status: "succeeded", result: "green", error: null });
        expect(after.steps.map(({ name, status }) => [name, status])).toEqual([
          ["pack", "succeeded"],
          ["ship", "succeeded"],
        ]);
      }).pipe(Effect.scoped),
    );

  it.effect("goes on once it can read whether it was interrupted; an action fails meanwhile", () =>
    Effect.gen(function* () {
      const { pico, sql, quiet } = yield* world();
      const { value, lines } = yield* logged(pico());
      const { start, hold, release, until, call, ended } = value;
      yield* hold("tag");
      yield* start(nth(1), "acme/ci/release", { name: "a" });
      yield* until("tag starts");
      yield* sql("ALTER TABLE executions RENAME COLUMN interrupting TO gone");
      yield* release("tag");
      yield* Effect.repeat(quiet, { until: () => warned(lines) });
      const asked = yield* call("pico/automation/interrupt", { execution: nth(1) });
      yield* sql("ALTER TABLE executions RENAME COLUMN gone TO interrupting");
      expect(asked._tag).toBe("Failure");
      expect(lines.filter(({ level }) => level === "Warn").map((line) => line.execution)).toEqual([
        nth(1),
      ]);
      expect((yield* ended(nth(1))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect.each(["INSERT ON steps", "INSERT ON cluster_replies"])(
    "does not hold up a stop of pico, also in a compensation, and goes on after it: %s",
    (writes) =>
      Effect.gen(function* () {
        const { pico, sql, quiet } = yield* world();
        yield* Effect.gen(function* () {
          const { start, hold, release, until } = yield* pico();
          yield* hold("run-tests");
          yield* hold("unmount");
          yield* start(nth(1), "acme/ci/check", { repo: "a" });
          yield* start(nth(2), "acme/ci/rollback", { name: "a" });
          yield* until("run-tests head-of-a starts");
          yield* until("unmount starts");
          yield* sql(refuseTo(writes));
          yield* release("run-tests");
          yield* release("unmount");
          yield* quiet;
        }).pipe(Effect.scoped);
        yield* sql(accept);
        const { ended } = yield* pico();
        expect((yield* ended(nth(1))).status).toBe("succeeded");
        expect(yield* ended(nth(2))).toMatchObject({ status: "failed", error: "no disk" });
      }).pipe(Effect.scoped),
  );

  for (const signal of ["SIGTERM", "SIGKILL"] as const)
    it.live(
      `goes on after a ${signal} that comes meanwhile`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const sql = sqlIn(dir);
          const first = yield* started(dir);
          yield* first.hold("run-tests");
          yield* first.start(nth(1), "acme/ci/check", { repo: "pico" });
          yield* first.until("run-tests head-of-pico starts");
          yield* sql(refuseTo("INSERT ON cluster_replies"));
          yield* first.release("run-tests");
          yield* first.until("run-tests head-of-pico ends");
          yield* Effect.sleep("1500 millis");
          const found = yield* first.execution(nth(1));
          expect(yield* first.stop(signal)).toBeLessThan(3500);
          yield* sql(accept);
          const second = yield* started(dir);
          expect(found.status).toBe("running");
          expect(yield* second.ended(nth(1))).toMatchObject({
            status: "succeeded",
            result: { head: "head-of-pico", tests: "green" },
          });
        }).pipe(Effect.scoped),
      ownProcess,
    );
});

describe("an execution found running when pico starts", () => {
  it.effect("goes on once pico can read it", () =>
    Effect.gen(function* () {
      const { pico, sql, quiet } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, until } = yield* pico();
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/check", { repo: "pico" });
        yield* until("run-tests head-of-pico starts");
      }).pipe(Effect.scoped);
      yield* sql("ALTER TABLE executions RENAME COLUMN payload TO gone");
      const lines: Array<Line> = [];
      const starting = yield* Effect.forkScoped(logged(pico(), lines));
      yield* Effect.repeat(quiet, { until: () => lines.some(({ level }) => level !== "Info") });
      yield* sql("ALTER TABLE executions RENAME COLUMN gone TO payload");
      const { value } = yield* Effect.raceFirst(Fiber.join(starting), Effect.forever(quiet));
      yield* value.release("run-tests");
      expect((yield* value.ended(nth(1))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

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
