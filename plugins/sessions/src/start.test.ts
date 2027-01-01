import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { InputId, LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  create,
  I2,
  I3,
  jobsOf,
  makeGate,
  gatedJobs,
  R1,
  reply,
  runningJob,
  scriptedModels,
  sendDirectly,
  settle,
  runEnds,
  spawnDirectly,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const newest = (session: typeof R1) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ last }) => last ?? Seq.make(0),
  );

const sendB = Effect.flatMap(
  Actions.call(LoopApi.actions.send, {
    session: R1,
    id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXM1"),
    text: "B",
  }),
  (sent) => (sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die("B was not written")),
);

// pico/jobs, except that the first start from pico/sessions fails, as when the daemon stops before
// it.
const failingFirstStart = (): typeof jobs => {
  let failed = false;
  return {
    ...jobs,
    setup: () =>
      Effect.map(jobs.setup(), (handlers) => ({
        ...handlers,
        start: {
          run: (input, call) =>
            call.by !== "pico/sessions" || failed
              ? handlers.start.run(input, call)
              : Effect.suspend(() => {
                  failed = true;
                  return ActionFailed.failed("pico/jobs is stopping");
                }),
        },
      })),
  };
};

describe("the start of a child's job", () => {
  it.effect(
    "is the parent's place at the spawn call, also when the job is recorded after a restart and the parent has moved on",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const first = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const place = yield* newest(R1);
            yield* Effect.exit(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }));
            const b = yield* sendB;
            return { place, b, jobs: (yield* jobsOf(R1)).jobs };
          }),
          { jobs: failingFirstStart() },
        );
        const again = yield* scriptedModels;
        const listed = yield* asUi(
          dir,
          again,
          Effect.gen(function* () {
            yield* settle;
            return (yield* jobsOf(R1)).jobs;
          }),
        );
        expect(first.jobs).toStrictEqual([]);
        expect(first.place).toBeLessThan(first.b);
        expect(listed.map(({ start }) => start)).toStrictEqual([first.place]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the parent's place at the send call, also when the job is recorded after a restart and the parent has moved on",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const first = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            yield* answer(models, R1, text("等着"));
            yield* answer(models, spawned.session, text("ok"));
            yield* answer(models, R1, text("好"));
            yield* until(
              R1,
              (entries) => entries.filter(({ kind }) => kind === "run-end").length >= 2,
            );
            return spawned.session;
          }),
        );
        const second = yield* scriptedModels;
        const stopped = yield* asUi(
          dir,
          second,
          Effect.gen(function* () {
            yield* settle;
            const place = yield* newest(R1);
            yield* Effect.exit(sendDirectly({ child: first, prompt: "Again", session: R1 }));
            const b = yield* sendB;
            return { place, b };
          }),
          { jobs: failingFirstStart() },
        );
        const third = yield* scriptedModels;
        const listed = yield* asUi(
          dir,
          third,
          Effect.gen(function* () {
            yield* settle;
            return (yield* jobsOf(R1)).jobs;
          }),
        );
        expect(stopped.place).toBeLessThan(stopped.b);
        expect(listed.map(({ start }) => start)).toContain(stopped.place);
        expect(listed).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  for (const ended of [false, true])
    it.effect(
      `is the parent's newest entry before the run a child started by itself, also when the report comes after the parent has moved on, ${ended ? "the run ended" : "the run open"}`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const models = yield* scriptedModels;
          const finish = yield* makeGate;
          const seen = yield* asUi(
            dir,
            models,
            Effect.gen(function* () {
              yield* started(R1, dir);
              const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
              if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
              const child = spawned.session;
              const spawnedJob = yield* runningJob(R1, child);
              yield* answer(models, R1, text("等着"));
              yield* answer(models, child, text("ok"));
              yield* Deferred.await(finish.reached);
              yield* until(R1, runEnds(1));
              const place = yield* newest(R1);
              yield* Actions.call(LoopApi.actions.send, {
                session: child,
                id: I2,
                text: "Once more",
              });
              const run = yield* models.next(child);
              if (ended) {
                yield* reply(run, text("done"));
                yield* until(child, runEnds(2));
              }
              const b = yield* sendB;
              yield* Deferred.succeed(finish.release, undefined);
              yield* settle;
              const listed = yield* jobsOf(R1);
              return { place, b, spawnedJob, jobs: listed.jobs };
            }),
            { jobs: gatedJobs("pico/sessions", finish) },
          );
          expect(seen.place).toBeLessThan(seen.b);
          expect(
            seen.jobs.filter(({ id }) => id !== seen.spawnedJob).map(({ start }) => start),
          ).toStrictEqual([seen.place]);
        }).pipe(Effect.scoped),
    );
});

// pico/jobs, except that once armed, each start from pico/sessions completes reached and waits for
// release before it runs.
const armedStart = (
  armed: { on: boolean },
  gate: { reached: Deferred.Deferred<void>; release: Deferred.Deferred<void> },
): typeof jobs => ({
  ...jobs,
  setup: () =>
    Effect.map(jobs.setup(), (handlers) => ({
      ...handlers,
      start: {
        run: (input, call) =>
          call.by === "pico/sessions" && armed.on
            ? Effect.andThen(
                Effect.andThen(
                  Deferred.succeed(gate.reached, undefined),
                  Deferred.await(gate.release),
                ),
                handlers.start.run(input, call),
              )
            : handlers.start.run(input, call),
      },
    })),
});

describe("the place a child's job reads before it waits", () => {
  it.effect(
    "a spawn reads the parent's place at the call, not after the spawned hook, and B sent meanwhile is later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const holding = Plugin.define(Plugin.api("acme/holding", {}), {
          setup: () =>
            Hooks.on(
              SessionsApi.hooks.spawned,
              (value) =>
                Effect.andThen(
                  Deferred.succeed(reached, undefined),
                  Effect.as(Deferred.await(release), value),
                ),
              { stage: "extend" },
            ),
        });
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const place = yield* newest(R1);
            const spawning = yield* Effect.forkScoped(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }),
            );
            yield* Deferred.await(reached);
            const b = yield* sendB;
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(spawning);
            return { place, b, jobs: (yield* jobsOf(R1)).jobs };
          }),
          { more: [holding] },
        );
        expect(seen.place).toBeLessThan(seen.b);
        expect(seen.jobs.map(({ start }) => start)).toStrictEqual([seen.place]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a send reads the parent's place at the call, not after it got the child's lock, and B sent meanwhile is later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const armed = { on: false };
        const gate = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const child = spawned.session;
            yield* answer(models, R1, text("等着"));
            yield* answer(models, child, text("ok"));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(2));
            armed.on = true;
            yield* Actions.call(LoopApi.actions.send, {
              session: child,
              id: I2,
              text: "Once more",
            });
            yield* reply(yield* models.next(child), text("done"));
            yield* until(child, runEnds(2));
            yield* Deferred.await(gate.reached);
            yield* Actions.call(LoopApi.actions.send, { session: R1, id: I3, text: "Meanwhile" });
            const place = yield* newest(R1);
            const sending = yield* Effect.forkScoped(
              sendDirectly({ child, prompt: "Again", session: R1 }),
            );
            yield* settle;
            const b = yield* sendB;
            yield* Deferred.succeed(gate.release, undefined);
            yield* Fiber.join(sending);
            yield* settle;
            return { place, b, jobs: (yield* jobsOf(R1)).jobs };
          }),
          { jobs: armedStart(armed, gate) },
        );
        expect(seen.place).toBeLessThan(seen.b);
        expect(seen.jobs.map(({ start }) => start)).toContain(seen.place);
        expect(seen.jobs.map(({ start }) => start)).not.toContain(seen.b);
      }).pipe(Effect.scoped),
  );
});
