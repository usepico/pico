import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { jobs } from "@usepico/jobs";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ProfilesApi } from "@usepico/profiles/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import {
  answer,
  archive,
  asUi,
  create,
  found,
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

const spawned = (parent: SessionId, cwd: string, profile?: string) =>
  Effect.flatMap(
    spawnDirectly({
      prompt: "Say ok",
      cwd,
      session: parent,
      ...(profile === undefined ? {} : { profile }),
    }),
    (answer) =>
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
    "from a spawn: the child is archived again once the message unarchived it, and the parent's job for it ends cancelled",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const start = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawning = yield* Effect.forkChild(spawned(R1, dir));
            yield* Deferred.await(start.reached);
            yield* archive(R1);
            yield* Deferred.succeed(start.release, undefined);
            const child = yield* Fiber.join(spawning);
            const parent = yield* until(
              R1,
              (entries) => inputsFrom(entries, "pico/jobs").length > 0,
            );
            return {
              child: kindsOf(yield* until(child, runEnded)),
              jobs: (yield* jobsOf(R1)).jobs.map(({ state }) => state),
              report: inputsFrom(parent, "pico/jobs").map(({ text }) => text.split("\n").at(-1)),
            };
          }),
          { jobs: gatedStart({ on: true }, start) },
        );
        expect(seen).toStrictEqual({
          child: ["model", "archive", "archive", "input", "run-start", "run-end", "archive"],
          jobs: ["cancelled"],
          report: ["Run 1 was interrupted."],
        });
      }).pipe(Effect.scoped),
  );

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

describe("deleting an archived parent with a child and a grandchild", () => {
  it.effect(
    "deletes all three, with what pico/sessions, pico/workspaces, pico/profiles and pico/prune keep for them, and keeps the workspace's directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const { id } = yield* found(WorkspacesApi.actions.create, {
              name: "pico",
              projects: ["/x"],
            });
            const opened = yield* found(WorkspacesApi.actions.open, { workspace: id, session: R1 });
            if (opened._tag !== "Opened") return yield* Effect.die(opened._tag);
            yield* create(R1, opened.cwd);
            yield* found(ProfilesApi.actions.assign, { session: R1, profile: "reviewer" });
            const child = yield* spawned(R1, opened.cwd);
            const grandchild = yield* spawned(child, opened.cwd);
            const family = [R1, child, grandchild];
            for (const session of family)
              yield* Effect.orDie(
                Effect.andThen(
                  fs.makeDirectory(`${dir}/prune/${session}`, { recursive: true }),
                  fs.writeFileString(`${dir}/prune/${session}/INDEX.md`, "- notes\n"),
                ),
              );
            yield* archive(R1);
            yield* archive(child, false);
            const before = {
              profiles: yield* Effect.forEach(family, (session) =>
                found(ProfilesApi.actions.of, { session }),
              ),
              workspaces: yield* Effect.forEach(family, (session) =>
                Effect.map(found(WorkspacesApi.actions.of, { session }), (of) => of?.id),
              ),
            };
            const deleted = yield* remove(R1);
            return {
              id,
              before,
              deleted,
              sessions: yield* Effect.forEach(family, sessionOf),
              profiles: yield* Effect.forEach(family, (session) =>
                found(ProfilesApi.actions.of, { session }),
              ),
              workspaces: yield* Effect.forEach(family, (session) =>
                found(WorkspacesApi.actions.of, { session }),
              ),
              prune: yield* Effect.forEach(family, (session) =>
                Effect.orDie(fs.exists(`${dir}/prune/${session}`)),
              ),
              cwd: yield* Effect.orDie(fs.exists(opened.cwd)),
            };
          }).pipe(Effect.provide(BunFileSystem.layer)),
          {
            workspaces: true,
            prune: true,
            profiles: { profiles: { reviewer: { deny: ["pico/shell/*"] } } },
          },
        );
        expect(seen).toStrictEqual({
          id: seen.id,
          before: {
            profiles: ["reviewer", "reviewer", "reviewer"],
            workspaces: [seen.id, seen.id, seen.id],
          },
          deleted: { _tag: "Deleted" },
          sessions: [null, null, null],
          profiles: [null, null, null],
          workspaces: [null, null, null],
          prune: [false, false, false],
          cwd: true,
        });
      }).pipe(Effect.scoped),
  );
});
