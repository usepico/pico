import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { nth, world } from "../test/pico.ts";

const pico = Effect.flatMap(world(), (each) => each.pico());

describe("an execution", () => {
  it.effect(
    "runs its steps as the plugin that registered it, and another plugin's automation as a child execution",
    () =>
      Effect.gen(function* () {
        const { start, ended, childOf, did } = yield* pico;
        const answer = yield* start(nth(1), "acme/ci/check", { repo: "pico" });
        const parent = yield* ended(nth(1));
        const child = yield* ended(yield* childOf(nth(1)));
        expect(answer).toEqual({ _tag: "Started" });
        expect(parent).toMatchObject({
          id: nth(1),
          automation: "acme/ci/check",
          parent: null,
          payload: { repo: "pico" },
          status: "succeeded",
          result: { head: "head-of-pico", tests: "green" },
          error: null,
          steps: [{ name: "read-head", attempt: 1, status: "succeeded", result: "head-of-pico" }],
        });
        expect(child).toMatchObject({
          automation: "acme/tests/run",
          parent: nth(1),
          payload: { sha: "head-of-pico" },
          status: "succeeded",
          result: "green",
          steps: [{ name: "run-tests", attempt: 1, status: "succeeded" }],
        });
        expect(yield* did).toEqual([
          "head pico for acme/ci",
          "run-tests head-of-pico starts",
          "run-tests head-of-pico ends",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("starts once for an id, and again for a new id with the same payload", () =>
    Effect.gen(function* () {
      const { start, ended, list, did } = yield* pico;
      const answers = [
        yield* start(nth(1), "acme/ci/nap", { seconds: 0 }),
        yield* start(nth(1), "acme/ci/nap", { seconds: 0 }),
      ];
      yield* ended(nth(1));
      answers.push(yield* start(nth(1), "acme/ci/nap", { seconds: 0 }));
      answers.push(yield* start(nth(2), "acme/ci/nap", { seconds: 0 }));
      yield* ended(nth(2));
      expect(answers.map(({ _tag }) => _tag)).toEqual([
        "Started",
        "Duplicate",
        "Duplicate",
        "Started",
      ]);
      expect((yield* did).filter((line) => line === "wake-up ends")).toHaveLength(2);
      expect((yield* list({ automation: "acme/ci/nap" })).map(({ id }) => id)).toEqual([
        nth(2),
        nth(1),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("is listed newest first, also among those that started in one millisecond", () =>
    Effect.gen(function* () {
      const { start, list } = yield* pico;
      const ids = [2, 1, 4, 3].map(nth);
      yield* Effect.forEach(ids, (id) => start(id, "acme/ci/broken", { name: "a" }));
      const all = yield* list({ automation: "acme/ci/broken" });
      expect(new Set(all.map(({ started }) => started)).size).toBe(1);
      expect(all.map(({ id }) => id)).toEqual(ids.toReversed());
    }).pipe(Effect.scoped),
  );

  it.effect("shows how it failed, and each attempt of a step that was retried", () =>
    Effect.gen(function* () {
      const { start, ended } = yield* pico;
      yield* start(nth(1), "acme/ci/deploy", { name: "web-1" });
      yield* start(nth(2), "acme/ci/broken", { name: "a" });
      yield* start(nth(3), "acme/ci/flaky", { name: "a" });
      const [deploy, broken, flaky] = yield* Effect.forEach([1, 2, 3], (n) => ended(nth(n)));
      expect(deploy).toMatchObject({ status: "failed", error: { host: "web-1", code: 7 } });
      expect(broken).toMatchObject({ status: "failed", error: "no disk", result: null });
      expect(flaky).toMatchObject({
        status: "succeeded",
        steps: [
          { name: "push", attempt: 1, status: "failed", error: "refused 1" },
          { name: "push", attempt: 2, status: "failed", error: "refused 2" },
          { name: "push", attempt: 3, status: "succeeded", error: null },
        ],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("waits for a child without cutting a step it runs beside it", () =>
    Effect.gen(function* () {
      const { start, hold, release, until, ended, did } = yield* pico;
      yield* hold("lint");
      yield* start(nth(1), "acme/ci/beside", { name: "a" });
      yield* until("lint starts");
      yield* until("run-tests a ends");
      yield* release("lint");
      yield* ended(nth(1));
      expect((yield* did).filter((line) => line.startsWith("lint"))).toEqual([
        "lint starts",
        "lint ends",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "runs a child to undo a step of a run that failed, without running the body again",
    () =>
      Effect.gen(function* () {
        const { start, ended, childOf, did } = yield* pico;
        yield* start(nth(1), "acme/ci/undone", { name: "a" });
        expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error: "no disk" });
        expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
        expect((yield* did).filter((line) => line === "the body starts")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("goes on after a step that sleeps and runs a child", () =>
    Effect.gen(function* () {
      const { start, ended, did } = yield* pico;
      yield* start(nth(1), "acme/ci/nested", { name: "tag" });
      expect(yield* ended(nth(1))).toMatchObject({
        status: "succeeded",
        steps: [{ name: "outer-step", status: "succeeded" }],
      });
      expect((yield* did).at(-1)).toBe("the step ends");
    }).pipe(Effect.scoped),
  );

  it.effect("waits in a compensation for a child that sleeps, and runs what follows the wait", () =>
    Effect.gen(function* () {
      const { start, ended, childOf, did } = yield* pico;
      yield* start(nth(1), "acme/ci/unwind", { name: "5" });
      expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error: "no disk" });
      expect((yield* ended(yield* childOf(nth(1)))).status).toBe("succeeded");
      expect(yield* did).toEqual([
        "the body starts",
        ...["mount", "watch", "lie-down", "wake-up", "tidy"].flatMap((n) => [
          `${n} starts`,
          `${n} ends`,
        ]),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("fails when it waits for itself or for a child it detached, and starts no child", () =>
    Effect.gen(function* () {
      const { start, ended, childOf, list } = yield* pico;
      yield* start(nth(1), "acme/ci/itself", { name: "a" });
      yield* start(nth(2), "acme/ci/unlinked", { name: "a" });
      const [itself, unlinked] = yield* Effect.forEach([1, 2], (n) => ended(nth(n)));
      expect(itself).toMatchObject({
        status: "failed",
        error: `acme/ci/itself.execute: execution "${yield* childOf(nth(1))}" cannot await itself`,
      });
      expect(unlinked).toMatchObject({
        status: "failed",
        error: "acme/tests/run.execute: detached requires discard",
      });
      expect(yield* list({ automation: "acme/tests/run" })).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("does not start for an automation nobody registered or a payload it refuses", () =>
    Effect.gen(function* () {
      const { start, call, list } = yield* pico;
      const unknown = yield* start(nth(1), "acme/ci/other", {});
      const refused = yield* call("pico/automation/start", {
        id: nth(1),
        automation: "acme/ci/check",
        payload: { repo: 7 },
      });
      expect(unknown).toEqual({ _tag: "NoAutomation" });
      expect(refused).toMatchObject({ _tag: "Failure", code: "failed" });
      expect(refused).toHaveProperty("message", expect.stringContaining('["repo"]'));
      expect(yield* list({})).toEqual([]);
    }).pipe(Effect.scoped),
  );
});
