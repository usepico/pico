import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import { nth, world } from "../test/pico.ts";

const pico = Effect.flatMap(world(), (each) => each.pico());

describe("interrupt", () => {
  it.effect(
    "a parent and the child it waits for both end interrupted: the child's step stops, the parent's compensation runs once, and other executions go on",
    () =>
      Effect.gen(function* () {
        const { start, hold, release, until, interrupt, ended, childOf, did } = yield* pico;
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/check", { repo: "pico" });
        yield* start(nth(2), "acme/ci/check", { repo: "other" });
        yield* until("run-tests head-of-pico starts");
        yield* until("run-tests head-of-other starts");
        const answers = [yield* interrupt(nth(1)), yield* interrupt(nth(1))];
        const parent = yield* ended(nth(1));
        const child = yield* ended(yield* childOf(nth(1)));
        yield* release("run-tests");
        const other = yield* ended(nth(2));
        expect(answers).toEqual([{ _tag: "Interrupting" }, { _tag: "Interrupting" }]);
        expect([parent, child, other].map(({ status }) => status)).toEqual([
          "interrupted",
          "interrupted",
          "succeeded",
        ]);
        expect(parent.steps.map(({ name, status }) => [name, status])).toEqual([
          ["read-head", "succeeded"],
          ["undo-head", "succeeded"],
        ]);
        expect(child.steps.map(({ name, status }) => [name, status])).toEqual([
          ["run-tests", "interrupted"],
        ]);
        const lines = yield* did;
        expect(lines).not.toContain("run-tests head-of-pico ends");
        expect(lines.filter((line) => line.startsWith("undo-head"))).toEqual([
          "undo-head pico starts",
          "undo-head pico ends",
        ]);
        expect(yield* interrupt(nth(1))).toEqual({ _tag: "AlreadyEnded", status: "interrupted" });
        expect(yield* interrupt(nth(9))).toEqual({ _tag: "NotFound" });
      }).pipe(Effect.scoped),
  );

  it.effect("a child interrupted on its own fails its parent with a message that names it", () =>
    Effect.gen(function* () {
      const { start, hold, until, interrupt, ended, childOf } = yield* pico;
      yield* hold("run-tests");
      yield* start(nth(1), "acme/ci/check", { repo: "pico" });
      yield* until("run-tests head-of-pico starts");
      const child = yield* childOf(nth(1));
      yield* interrupt(child);
      const parent = yield* ended(nth(1));
      expect((yield* ended(child)).status).toBe("interrupted");
      expect(parent).toMatchObject({
        status: "failed",
        error: `acme/tests/run execution ${child} was interrupted`,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("an execution that already undoes a failure finishes that once and stays failed", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      const { start, hold, release, until, interrupt, ended, did } = yield* pico();
      yield* hold("unmount");
      yield* start(nth(1), "acme/ci/rollback", { name: "a" });
      yield* until("unmount starts");
      yield* interrupt(nth(1));
      yield* quiet;
      yield* release("unmount");
      const end = yield* ended(nth(1));
      expect(end).toMatchObject({ status: "failed", error: "no disk" });
      expect(yield* did).toEqual(
        ["grow", "mount", "unmount", "shrink"].flatMap((n) => [`${n} starts`, `${n} ends`]),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("a child that undoes a step of a failed execution finishes", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      const { start, hold, release, until, interrupt, ended, childOf } = yield* pico();
      yield* hold("run-tests");
      yield* start(nth(1), "acme/ci/undone", { name: "a" });
      yield* until("run-tests a starts");
      yield* interrupt(nth(1));
      yield* quiet;
      yield* release("run-tests");
      expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
      expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error: "no disk" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a compensation that runs a child finishes it, also when an interrupt comes again",
    () =>
      Effect.gen(function* () {
        const { start, hold, release, until, interrupt, ended, childOf } = yield* pico;
        yield* hold("verify");
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/outer", { name: "a" });
        yield* until("verify starts");
        const undone = yield* childOf(nth(1));
        yield* interrupt(undone);
        yield* until("run-tests a starts");
        yield* interrupt(undone);
        yield* interrupt(nth(1));
        yield* release("run-tests");
        expect((yield* ended(undone)).status).toBe("interrupted");
        expect((yield* ended(yield* childOf(undone))).status).toBe("succeeded");
        expect((yield* ended(nth(1))).status).toBe("interrupted");
      }).pipe(Effect.scoped),
  );

  it.effect("a compensation that runs a child in an Activity finishes it", () =>
    Effect.gen(function* () {
      const { start, hold, release, until, interrupt, ended, childOf } = yield* pico;
      yield* hold("watch");
      yield* start(nth(1), "acme/ci/revert", { name: "1" });
      yield* start(nth(2), "acme/ci/revert", { name: "2" });
      yield* until("watch starts");
      yield* interrupt(nth(1));
      yield* until("lie-down starts");
      expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
      expect((yield* ended(nth(1))).status).toBe("interrupted");
      yield* release("watch");
      expect(yield* ended(nth(2))).toMatchObject({ status: "failed", error: "no disk" });
      expect((yield* ended(yield* childOf(nth(2)))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect("a child that a compensation runs stops when it is interrupted itself", () =>
    Effect.gen(function* () {
      const { start, hold, until, interrupt, ended, childOf, did } = yield* pico;
      yield* hold("lie-down");
      yield* start(nth(1), "acme/ci/revert", { name: "1" });
      yield* until("lie-down starts");
      const child = yield* childOf(nth(1));
      yield* interrupt(child);
      expect(yield* ended(child)).toMatchObject({
        status: "interrupted",
        steps: [{ name: "lie-down", status: "interrupted" }],
      });
      yield* ended(nth(1));
      expect(yield* did).not.toContain("wake-up starts");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "an execution that waits for a child another one started leaves the child running",
    () =>
      Effect.gen(function* () {
        const { quiet, pico } = yield* world();
        const { start, hold, release, until, interrupt, ended, childOf } = yield* pico();
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/beside", { name: "a" });
        yield* until("run-tests a starts");
        const child = yield* childOf(nth(1));
        yield* start(nth(2), "acme/ci/relay", { name: "a" });
        yield* until("pack ends");
        yield* quiet;
        yield* interrupt(nth(2));
        expect((yield* ended(nth(2))).status).toBe("interrupted");
        yield* release("run-tests");
        expect((yield* ended(child)).status).toBe("succeeded");
        expect((yield* ended(nth(1))).status).toBe("succeeded");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "an execution that waits for a sleeping child another one started leaves it asleep",
    () =>
      Effect.gen(function* () {
        const { pico, quiet, tick, query, untilAsleep, now, moveTo } = yield* world();
        const { start, until, interrupt, ended, childOf, execution } = yield* pico();
        yield* start(nth(1), "acme/ci/rest", { name: "30" });
        yield* until("lie-down ends");
        yield* untilAsleep;
        yield* start(nth(2), "acme/ci/rest", { name: "30" });
        yield* Effect.repeat(
          Effect.andThen(
            tick,
            query(
              `SELECT count(*) AS count FROM cluster_messages WHERE tag = 'parent' AND payload LIKE '%${nth(2)}%'`,
            ),
          ),
          { until: ([row]) => row?.["count"] === 1 },
        );
        yield* interrupt(nth(2));
        expect((yield* ended(nth(2))).status).toBe("interrupted");
        const child = yield* childOf(nth(1));
        yield* quiet;
        expect((yield* execution(child)).status).toBe("running");
        yield* moveTo(now() + 30_000);
        expect((yield* ended(child)).status).toBe("succeeded");
        expect((yield* ended(nth(1))).status).toBe("succeeded");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a child started without waiting stops with its parent, and a detached one goes on",
    () =>
      Effect.gen(function* () {
        const { start, hold, release, until, interrupt, ended, list } = yield* pico;
        yield* hold("watch");
        yield* hold("run-tests");
        yield* start(nth(1), "acme/ci/scatter", { name: "a" });
        yield* until("run-tests a-linked starts");
        yield* until("run-tests a-detached starts");
        yield* interrupt(nth(1));
        yield* ended(nth(1));
        yield* release("run-tests");
        const tests = yield* list({ automation: "acme/tests/run" });
        const ends = yield* Effect.forEach(tests, ({ id }) => ended(id));
        expect(
          ends.map(({ payload, parent, status }) => ({ payload, parent, status })).toReversed(),
        ).toEqual([
          { payload: { sha: "a-linked" }, parent: nth(1), status: "interrupted" },
          { payload: { sha: "a-detached" }, parent: null, status: "succeeded" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { step: "failed", holds: [], undone: ["unmount starts", "unmount ends"] },
    { step: "runs", holds: ["mount"], undone: [] },
  ])(
    "ends an execution whose workflow suspends on failure, when its step $step",
    ({ step, holds, undone }) =>
      Effect.gen(function* () {
        const { quiet, pico } = yield* world();
        const { start, hold, until, interrupt, ended, did } = yield* pico();
        yield* Effect.forEach(holds, hold);
        yield* start(nth(1), "acme/ci/halt", { name: "a" });
        yield* until(step === "failed" ? "fill starts" : "mount starts");
        yield* quiet;
        yield* interrupt(nth(1));
        expect((yield* ended(nth(1))).status).toBe("interrupted");
        expect((yield* did).filter((line) => line.startsWith("unmount"))).toEqual(undone);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends an execution whose workflow suspends on failure once its finished step has released what it held",
    () =>
      Effect.gen(function* () {
        const { quiet, pico } = yield* world();
        const { start, hold, release, until, interrupt, cleaning, execution, ended, did } =
          yield* pico();
        yield* hold("cleanup-lock-mount");
        yield* start(nth(1), "acme/ci/halt", { name: "a" });
        yield* until("mount ends");
        yield* interrupt(nth(1));
        yield* cleaning("lock-mount");
        yield* quiet;
        const found = yield* execution(nth(1));
        yield* release("cleanup-lock-mount");
        expect(found.status).toBe("running");
        expect((yield* ended(nth(1))).status).toBe("interrupted");
        expect(yield* did).toContain("lock-mount is cleaned up");
      }).pipe(Effect.scoped),
  );

  it.effect("answers Interrupting for one that ends right after its interrupt was saved", () =>
    Effect.gen(function* () {
      const { sql, pico } = yield* world();
      const { start, hold, until, interrupt } = yield* pico();
      yield* hold("run-tests");
      yield* start(nth(1), "acme/tests/run", { sha: "a" });
      yield* until("run-tests a starts");
      yield* sql(`
        CREATE TRIGGER ends AFTER UPDATE OF interrupting ON executions
        BEGIN UPDATE executions SET status = 'succeeded', ended = 1 WHERE id = NEW.id; END
      `);
      expect(yield* interrupt(nth(1))).toEqual({ _tag: "Interrupting" });
    }).pipe(Effect.scoped),
  );

  it.effect("answers Interrupting only when it stops the execution that starts beside it", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      // Switches between the two calls often, at another point for each execution.
      const { start, hold, release, interrupt, ended } = yield* pico().pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 40),
      );
      yield* hold("run-tests");
      const answers = yield* Effect.forEach(
        Array.from({ length: 30 }, (_, n) => n),
        (n) =>
          Effect.map(
            Effect.all(
              [
                Effect.andThen(Effect.repeat(Effect.yieldNow, { times: n }), interrupt(nth(n + 1))),
                start(nth(n + 1), "acme/tests/run", { sha: `${n}` }),
              ],
              { concurrency: 2 },
            ),
            ([{ _tag }]) => _tag,
          ),
      );
      yield* quiet;
      yield* release("run-tests");
      const ends = yield* Effect.forEach(answers, (_, n) => ended(nth(n + 1)));
      expect(ends.map(({ status }) => status)).toEqual(
        answers.map((answer) => (answer === "Interrupting" ? "interrupted" : "succeeded")),
      );
    }).pipe(Effect.scoped),
  );
});
