import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import {
  asUi,
  begin,
  create,
  dataDir,
  end,
  inputsKeyed,
  J1,
  J2,
  J3,
  J4,
  readAll,
  S1,
  S9,
  scriptedModels,
  settle,
  until,
  untilSleeping,
  watchedLoop,
} from "../test/jobs.ts";

describe("delivery", () => {
  it.effect(
    "a report pico/loop did not take is delivered once on the next start and never again, a report for a session that no longer exists is not sent again, and a running job stays running",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* dataDir;
        const first = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            const finished = yield* end({ id: J1, state: "done", report: "12 passed" });
            return { finished, notices: inputsKeyed(J1)(yield* readAll(S1)).length };
          }),
          { loop: watchedLoop([J1]).definition },
        );
        const second = watchedLoop([J3]);
        const resent = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const entries = yield* until(S1, (all) => inputsKeyed(J1)(all).length > 0);
            yield* begin({ id: J4, session: S9, title: "gone" });
            yield* end({ id: J4, state: "done", report: "nobody reads this" });
            yield* begin({ id: J3, session: S1, title: "bun build" });
            yield* end({ id: J3, state: "failed", report: "exit 1" });
            return inputsKeyed(J1)(entries).map(({ data }) => data);
          }),
          { loop: second.definition },
        );
        const third = watchedLoop();
        const last = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const entries = yield* until(S1, (all) => inputsKeyed(J3)(all).length > 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return {
              notices: [J1, J3].map((id) => inputsKeyed(id)(entries).length),
              running: listed.jobs.filter(({ state }) => state === "running").map(({ id }) => id),
            };
          }),
          { loop: third.definition },
        );
        expect(first).toStrictEqual({ finished: { _tag: "Finished" }, notices: 0 });
        expect(resent).toStrictEqual([
          {
            from: "pico/jobs",
            text: `job ${J1} done: acme/worker "bun test"\n12 passed`,
            notice: true,
          },
        ]);
        expect(second.notified).toStrictEqual([J1, J4, J3]);
        expect(third.notified).toStrictEqual([J3]);
        expect(last).toStrictEqual({ notices: [1, 1], running: [J2] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a report pico/loop did not take goes out once when another job's report goes out, after that report",
    () =>
      Effect.gen(function* () {
        const failing = [J1];
        const loop = watchedLoop(failing);
        const inputs = yield* asUi(
          yield* dataDir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* end({ id: J1, state: "done", report: "12 passed" });
            failing.length = 0;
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
        const dir = yield* dataDir;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            for (const id of [J1, J2, J3, J4]) yield* begin({ id, session: S1, title: "bun test" });
            yield* end({ id: J1, state: "done", report: "12 passed" });
            yield* end({ id: J2, state: "done", report: "clean" });
          }),
          { loop: watchedLoop([J1, J2]).definition },
        );
        const slow = watchedLoop([J1, J2], "slow");
        const seen = yield* asUi(
          dir,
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
          { loop: slow.definition },
        );
        expect(seen.finished).toStrictEqual(
          Exit.succeed({ answers: [{ _tag: "Finished" }, { _tag: "Finished" }], at: 0 }),
        );
        expect(seen.notices).toStrictEqual([1, 1]);
        expect(slow.notified).toStrictEqual([J1, J3, J4, J2, J1, J2]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a report whose notice was written before the daemon stopped is not written again on the next start",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* dataDir;
        const first = watchedLoop([J1], "after");
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* end({ id: J1, state: "done", report: "12 passed" });
          }),
          { loop: first.definition },
        );
        const second = watchedLoop();
        const notices = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* end({ id: J2, state: "done", report: "clean" });
            const entries = yield* readAll(S1);
            return [J1, J2].map((id) => inputsKeyed(id)(entries).length);
          }),
          { loop: second.definition },
        );
        const third = watchedLoop();
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* begin({ id: J3, session: S1, title: "bun build" });
            yield* end({ id: J3, state: "done", report: "built" });
          }),
          { loop: third.definition },
        );
        expect(first.answered).toStrictEqual([`${J1} Sent`]);
        expect(second.answered.toSorted()).toStrictEqual([`${J1} Duplicate`, `${J2} Sent`]);
        expect(notices).toStrictEqual([1, 1]);
        expect(third.answered).toStrictEqual([`${J3} Sent`]);
      }).pipe(Effect.scoped),
  );
});
