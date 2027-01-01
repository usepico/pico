import { describe, expect, it } from "@effect/vitest";
import { Seq } from "@usepico/transcript/api";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  asUi,
  cancelJob,
  create,
  gatedJobs,
  gatedLoop,
  I2,
  inputsFrom,
  jobsOf,
  makeGate,
  R1,
  readAll,
  runningJob,
  reply,
  runEnds,
  scriptedModels,
  sendDirectly,
  settle,
  spawnDirectly,
  tempDir,
  text,
  answer,
  until,
} from "../test/sessions.ts";

describe("cancelling a child session's job", () => {
  it.effect("stops a child whose first prompt was still on its way", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const notify = yield* makeGate;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawning = yield* Effect.forkScoped(
            spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }),
          );
          yield* Deferred.await(notify.reached);
          const [job] = (yield* jobsOf(R1)).jobs;
          if (job === undefined) return yield* Effect.die("no job");
          const cancelling = yield* Effect.forkScoped(cancelJob(R1, job.id));
          yield* settle;
          yield* Deferred.succeed(notify.release, undefined);
          const spawned = yield* Fiber.join(spawning);
          if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
          const cancelled = yield* Fiber.join(cancelling);
          return {
            child: spawned.session,
            state: cancelled.job.state,
            childEntries: yield* readAll(spawned.session),
            parent: yield* readAll(R1),
          };
        }),
        { loop: gatedLoop("pico/sessions", { send: notify }) },
      );
      expect(seen.state).toBe("cancelled");
      expect(seen.childEntries.at(-1)).toMatchObject({
        kind: "run-end",
        data: { _tag: "Interrupted" },
      });
      expect(
        inputsFrom(seen.parent, "pico/jobs").map(({ text }) => text.split("\n").at(-1)),
      ).toStrictEqual(["Run 1 was interrupted."]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the child's next busy period running when the job's period ended before the cancel reached the child",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const interrupt = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const spawnedJob = yield* runningJob(R1, spawned.session);
            const child = spawned.session;
            const first = yield* models.next(child);
            const cancelling = yield* Effect.forkScoped(cancelJob(R1, spawnedJob));
            yield* Deferred.await(interrupt.reached);
            yield* reply(first, text("ok"));
            yield* until(child, runEnds(1));
            const sending = yield* Effect.forkScoped(
              sendDirectly({ child, prompt: "Now say done", session: R1 }),
            );
            const early = yield* Effect.raceFirst(
              Effect.asSome(models.next(child)),
              Effect.as(Effect.repeat(settle, { times: 10 }), Option.none()),
            );
            yield* Deferred.succeed(interrupt.release, undefined);
            const cancelled = yield* Fiber.join(cancelling);
            const second = Option.isSome(early) ? early.value : yield* models.next(child);
            yield* reply(second, text("done"));
            const sent = yield* Fiber.join(sending);
            const parent = yield* until(
              R1,
              (entries) => inputsFrom(entries, "pico/jobs").length >= 2,
            );
            return {
              first: spawnedJob,
              cancelled: cancelled.job,
              sent,
              childEntries: yield* readAll(child),
              jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
              parent,
            };
          }),
          { loop: gatedLoop("pico/sessions", { interrupt }) },
        );
        expect(seen.sent._tag).toBe("Sent");
        expect(seen.cancelled).toMatchObject({ id: seen.first, state: "done" });
        expect(
          seen.childEntries.flatMap(({ kind, data }) =>
            kind === "run-end" ? [(data as { _tag: string })._tag] : [],
          ),
        ).toStrictEqual(["Done", "Done"]);
        expect(seen.jobs.map(({ state }) => state)).toStrictEqual(["done", "done"]);
        expect(seen.jobs.map(({ id }) => id)).toContain(seen.first);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the child's next busy period running when the child woke again before its last period was recorded",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const finish = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const spawnedJob = yield* runningJob(R1, spawned.session);
            const child = spawned.session;
            yield* answer(models, child, text("ok"));
            yield* Deferred.await(finish.reached);
            const cancelling = yield* Effect.forkScoped(cancelJob(R1, spawnedJob));
            yield* settle;
            yield* Actions.call(LoopApi.actions.notify, {
              session: child,
              id: I2,
              text: "The tests passed",
              start: Seq.make(0),
            });
            const second = yield* models.next(child);
            yield* Deferred.succeed(finish.release, undefined);
            const cancelled = yield* Fiber.join(cancelling);
            yield* reply(second, text("done"));
            return {
              cancelled: cancelled.job.state,
              childEntries: yield* until(child, runEnds(2)),
            };
          }),
          { jobs: gatedJobs("pico/sessions", finish) },
        );
        expect(seen.cancelled).toBe("done");
        expect(
          seen.childEntries.flatMap(({ kind, data }) =>
            kind === "run-end" ? [(data as { _tag: string })._tag] : [],
          ),
        ).toStrictEqual(["Done", "Done"]);
      }).pipe(Effect.scoped),
  );
});
