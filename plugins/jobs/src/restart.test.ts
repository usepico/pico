import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import {
  asUi,
  begin,
  create,
  tempDir,
  end,
  inputsKeyed,
  J1,
  J2,
  J3,
  J4,
  J5,
  J6,
  readAll,
  S1,
  S9,
  scriptedModels,
  settle,
  until,
  untilSleeping,
  untilTrue,
  watchedLoop,
} from "../test/jobs.ts";

describe("delivery", () => {
  it.effect(
    "a report pico/loop did not take is delivered once on the next start and never again, a report for a session that no longer exists is not sent again, and a running job stays running; a report whose notice was written before the daemon stopped is not written again on the next start, and a job that ends after a restart is sent",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* tempDir;
        const first = watchedLoop({ [J1]: "before", [J5]: "after" });
        const firstSeen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* begin({ id: J5, session: S1, title: "bun fmt" });
            yield* end({ id: J5, state: "done", report: "formatted" });
            yield* TestClock.adjust(Duration.seconds(1));
            const finished = yield* end({ id: J1, state: "done", report: "12 passed" });
            const entries = yield* readAll(S1);
            return { finished, notices: [J1, J5].map((id) => inputsKeyed(id)(entries).length) };
          }),
          { dir, loop: first.definition },
        );
        const second = watchedLoop({ [J3]: "before" });
        const tries = (id: string) => second.notified.filter((notified) => notified === id).length;
        const resent = yield* asUi(
          models,
          Effect.gen(function* () {
            const entries = yield* until(S1, (all) => inputsKeyed(J1)(all).length > 0);
            yield* untilTrue(() => second.answered.length === 2);
            yield* begin({ id: J3, session: S1, title: "bun build" });
            yield* end({ id: J3, state: "failed", report: "exit 1" });
            yield* begin({ id: J4, session: S9, title: "gone" });
            yield* end({ id: J4, state: "done", report: "nobody reads this" });
            yield* untilTrue(() => tries(J3) === 2);
            yield* begin({ id: J6, session: S1, title: "bun check" });
            yield* end({ id: J6, state: "done", report: "ok" });
            yield* untilTrue(() => tries(J3) === 3);
            return inputsKeyed(J1)(entries).map(({ data }) => data);
          }),
          { dir, loop: second.definition },
        );
        const third = watchedLoop();
        const last = yield* asUi(
          models,
          Effect.gen(function* () {
            const entries = yield* until(S1, (all) => inputsKeyed(J3)(all).length > 0);
            yield* untilTrue(() => third.answered.length === 1);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* end({ id: J2, state: "done", report: "clean" });
            return {
              notices: [J1, J3, J5, J6].map((id) => inputsKeyed(id)(entries).length),
              running: listed.jobs.filter(({ state }) => state === "running").map(({ id }) => id),
            };
          }),
          { dir, loop: third.definition },
        );
        expect(firstSeen).toStrictEqual({ finished: { _tag: "Finished" }, notices: [0, 1] });
        expect(first.answered).toStrictEqual([`${J5} Sent`]);
        expect(resent).toStrictEqual([
          {
            from: "pico/jobs",
            text: `job ${J1} done: acme/worker "bun test"\n12 passed`,
            notice: true,
          },
        ]);
        expect(second.notified).toStrictEqual([J5, J1, J3, J4, J3, J6, J3]);
        expect(second.answered.toSorted()).toStrictEqual([
          `${J1} Sent`,
          `${J4} NoSession`,
          `${J5} Duplicate`,
          `${J6} Sent`,
        ]);
        expect(third.notified).toStrictEqual([J3, J2]);
        expect(third.answered.toSorted()).toStrictEqual([`${J2} Sent`, `${J3} Sent`]);
        expect(last).toStrictEqual({ notices: [1, 1, 1, 1], running: [J2] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a report pico/loop did not take goes out once when another job's report goes out, after that report",
    () =>
      Effect.gen(function* () {
        const fails: Record<string, "before"> = { [J1]: "before" };
        const loop = watchedLoop(fails);
        const inputs = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* end({ id: J1, state: "done", report: "12 passed" });
            delete fails[J1];
            yield* end({ id: J2, state: "done", report: "clean" });
            yield* until(S1, (all) => inputsKeyed(J1)(all).length > 0);
            yield* begin({ id: J3, session: S1, title: "bun build" });
            yield* end({ id: J3, state: "done", report: "built" });
            const entries = yield* readAll(S1);
            return entries.filter(({ kind }) => kind === "input").map(({ key }) => key);
          }),
          { loop: loop.definition },
        );
        expect(inputs).toStrictEqual([J2, J1, J3]);
        expect(loop.notified).toStrictEqual([J1, J2, J1, J3]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a finish answers at once, its own report sent, while older reports take three seconds each to fail; after them the older reports go out once more, not once per finish",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* tempDir;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            for (const id of [J1, J2, J3, J4]) yield* begin({ id, session: S1, title: "bun test" });
            yield* end({ id: J1, state: "done", report: "12 passed" });
            yield* end({ id: J2, state: "done", report: "clean" });
          }),
          { dir, loop: watchedLoop({ [J1]: "before", [J2]: "before" }).definition },
        );
        const slow = watchedLoop({ [J1]: "slow", [J2]: "slow" });
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* untilSleeping(3000);
            const finishing = yield* Effect.forkChild(
              Effect.exit(
                Effect.gen(function* () {
                  const answers = [
                    yield* end({ id: J3, state: "done", report: "built" }),
                    yield* end({ id: J4, state: "done", report: "shipped" }),
                  ];
                  return { answers, at: yield* Clock.currentTimeMillis };
                }),
              ),
            );
            const late = Effect.andThen(
              Effect.repeat(settle, { times: 10 }),
              Effect.andThen(TestClock.adjust(Duration.seconds(10)), Effect.never),
            );
            const finished = yield* Effect.raceFirst(Fiber.join(finishing), late);
            const entries = yield* readAll(S1);
            yield* TestClock.adjust(Duration.seconds(30));
            return {
              finished,
              notices: [J3, J4].map((id) => inputsKeyed(id)(entries).length),
            };
          }),
          { dir, loop: slow.definition },
        );
        expect(seen.finished).toStrictEqual(
          Exit.succeed({ answers: [{ _tag: "Finished" }, { _tag: "Finished" }], at: 0 }),
        );
        expect(seen.notices).toStrictEqual([1, 1]);
        expect(slow.notified).toStrictEqual([J1, J3, J4, J2, J1, J2]);
      }).pipe(Effect.scoped),
  );
});
