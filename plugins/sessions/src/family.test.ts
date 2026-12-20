import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { jobs } from "@usepico/jobs";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  archive,
  asUi,
  create,
  inputsFrom,
  jobsOf,
  kindsOf,
  makeGate,
  R1,
  scriptedModels,
  sendDirectly,
  settle,
  spawnDirectly,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const spawned = (parent: SessionId, cwd: string) =>
  Effect.flatMap(spawnDirectly({ prompt: "Say ok", cwd, session: parent }), (answer) =>
    answer._tag === "Spawned" ? Effect.succeed(answer.session) : Effect.die("no child"),
  );

const sessionOf = (session: SessionId) => Actions.call(TranscriptApi.actions.session, { session });

const runEnded = (entries: ReadonlyArray<Entry>) => entries.at(-1)?.kind === "archive";

const remove = (session: SessionId) => Actions.call(LoopApi.actions.delete, { session });

const failure = (session: SessionId) =>
  Effect.map(
    Effect.flip(Effect.andThen(remove(session), Effect.die("the delete answered"))),
    (failed) => failed.reason.message,
  );

// test/cleanup, a deleted handler that runs after pico/sessions' and fails the first time it runs
// for the session in failOnce.ref, after the test completes pause.release when pause is given.
const cleanup = (
  failOnce: { ref: SessionId | undefined },
  pause?: Effect.Success<typeof makeGate>,
) =>
  Plugin.define(Plugin.api("test/cleanup", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          Effect.gen(function* () {
            if (value.session !== failOnce.ref) return value;
            failOnce.ref = undefined;
            if (pause !== undefined) {
              yield* Deferred.succeed(pause.reached, undefined);
              yield* Deferred.await(pause.release);
            }
            return yield* Effect.fail("disk full");
          }),
        { stage: "extend" },
      ),
  });

// pico/jobs, except that a start from pico/sessions while armed.on completes gate.reached and
// waits until the test completes gate.release.
const gatedStart = (
  armed: { on: boolean },
  gate: Effect.Success<typeof makeGate>,
): typeof jobs => ({
  ...jobs,
  setup: (settings) =>
    Effect.map(jobs.setup(settings), (handlers) => ({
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

const keptMessage = (session: SessionId, plugin: string) =>
  `pico/loop kept session ${session}: the hook pico/loop/deleted failed, because the handler of ${plugin} failed; the details are in pico's log. Delete it again to retry, or turn ${plugin} off in pico.toml to delete the session without that plugin's cleanup.`;

describe("a parent's message to its child on its way when the parent is archived", () => {
  it.effect(
    "from session_send to an idle child: the child is archived again once the message unarchived it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const start = yield* makeGate;
        const armed = { on: false };
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* answer(models, child, text("ok"));
            yield* until(R1, (entries) => inputsFrom(entries, "pico/jobs").length > 0);
            armed.on = true;
            const sending = yield* Effect.forkChild(
              sendDirectly({ child, prompt: "Now say done", session: R1 }),
            );
            yield* Deferred.await(start.reached);
            yield* archive(R1);
            yield* Deferred.succeed(start.release, undefined);
            const sent = yield* Fiber.join(sending);
            yield* until(R1, (entries) => inputsFrom(entries, "pico/jobs").length > 1);
            return {
              sent: sent._tag,
              child: kindsOf(yield* until(child, runEnded)).slice(-7),
              jobs: (yield* jobsOf(R1)).jobs.map(({ state }) => state).toSorted(),
            };
          }),
          { jobs: gatedStart(armed, start) },
        );
        expect(seen).toStrictEqual({
          sent: "Sent",
          child: ["run-end", "archive", "archive", "input", "run-start", "run-end", "archive"],
          jobs: ["cancelled", "done"],
        });
      }).pipe(Effect.scoped),
  );
});

describe("deleting a parent when a cleanup after pico/sessions' fails on its child", () => {
  it.effect("fails and keeps the parent and the child; the next delete deletes both", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const failOnce: { ref: SessionId | undefined } = { ref: undefined };
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const child = yield* spawned(R1, dir);
          yield* archive(R1);
          failOnce.ref = child;
          const failed = yield* failure(R1);
          const kept = [yield* sessionOf(R1), yield* sessionOf(child)].map((s) => s !== null);
          return {
            child,
            failed,
            kept,
            again: yield* remove(R1),
            gone: [yield* sessionOf(R1), yield* sessionOf(child)],
          };
        }),
        { more: [cleanup(failOnce)] },
      );
      expect(seen).toStrictEqual({
        child: seen.child,
        failed: keptMessage(R1, "pico/sessions"),
        kept: [true, true],
        again: { _tag: "Deleted" },
        gone: [null, null],
      });
    }).pipe(Effect.scoped),
  );
});

describe("deleting a parent while its child's own delete runs", () => {
  it.effect(
    "waits for the child's delete and fails with it, keeping both; the next delete deletes both",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const failOnce: { ref: SessionId | undefined } = { ref: undefined };
        const pause = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* archive(R1);
            failOnce.ref = child;
            const childDelete = yield* Effect.forkChild(failure(child));
            yield* Deferred.await(pause.reached);
            const parentDelete = yield* Effect.forkChild(failure(R1));
            yield* settle;
            yield* Deferred.succeed(pause.release, undefined);
            const failed = [yield* Fiber.join(childDelete), yield* Fiber.join(parentDelete)];
            const kept = [yield* sessionOf(R1), yield* sessionOf(child)].map((s) => s !== null);
            return {
              child,
              failed,
              kept,
              again: yield* remove(R1),
              gone: [yield* sessionOf(R1), yield* sessionOf(child)],
            };
          }),
          { more: [cleanup(failOnce, pause)] },
        );
        expect(seen).toStrictEqual({
          child: seen.child,
          failed: [keptMessage(seen.child, "test/cleanup"), keptMessage(R1, "pico/sessions")],
          kept: [true, true],
          again: { _tag: "Deleted" },
          gone: [null, null],
        });
      }).pipe(Effect.scoped),
  );
});
