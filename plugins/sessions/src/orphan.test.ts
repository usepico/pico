import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  archive,
  asUi,
  create,
  eventually,
  failureMessage,
  jobsOf,
  makeGate,
  R1,
  scriptedModels,
  spawnDirectly,
  tempDir,
  type Gate,
} from "../test/sessions.ts";

const CHILD = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TX");
const noParent = `no session of pico/loop has the id ${R1}`;

// pico/loop, except that create of CHILD waits at its gate before it runs, as when the daemon is
// busy between spawn's last read of the parent and the create.
const holdingCreate = (gate: Gate): typeof loop => ({
  ...loop,
  setup: () =>
    Effect.map(loop.setup(), (handlers) => ({
      ...handlers,
      create: {
        run: (input, call) =>
          input.id === CHILD
            ? Effect.andThen(
                Effect.andThen(
                  Deferred.succeed(gate.reached, undefined),
                  Deferred.await(gate.release),
                ),
                handlers.create.run(input, call),
              )
            : handlers.create.run(input, call),
      },
    })),
});

// acme/holding keeps a delete of the parent inside its deleted hook until the gate opens.
const holdingDelete = (gate: Gate) =>
  Plugin.define(Plugin.api("acme/holding", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          value.session !== R1
            ? Effect.succeed(value)
            : Effect.as(
                Effect.andThen(
                  Deferred.succeed(gate.reached, undefined),
                  Deferred.await(gate.release),
                ),
                value,
              ),
        { stage: "extend" },
      ),
  });

const reaching = (gate: Gate) =>
  Effect.andThen(Deferred.succeed(gate.reached, undefined), Deferred.await(gate.release));

// pico/jobs, except that pico/sessions' start of a job waits at the gate before it runs.
const holdingStart = (gate: Gate): typeof jobs => ({
  ...jobs,
  setup: () =>
    Effect.map(jobs.setup(), (handlers) => ({
      ...handlers,
      start: {
        run: (input, call) =>
          call.by === "pico/sessions"
            ? Effect.andThen(reaching(gate), handlers.start.run(input, call))
            : handlers.start.run(input, call),
      },
    })),
});

// pico/loop, except that pico/sessions' send of a prompt to CHILD waits at the gate before it runs.
const holdingSend = (gate: Gate): typeof loop => ({
  ...loop,
  setup: () =>
    Effect.map(loop.setup(), (handlers) => ({
      ...handlers,
      send: {
        run: (input, call) =>
          input.session === CHILD && call.by === "pico/sessions"
            ? Effect.andThen(reaching(gate), handlers.send.run(input, call))
            : handlers.send.run(input, call),
      },
    })),
});

// acme/holding-child keeps a delete of CHILD inside its deleted hook until the gate opens.
const holdingChildDelete = (gate: Gate) =>
  Plugin.define(Plugin.api("acme/holding-child", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          value.session === CHILD ? Effect.as(reaching(gate), value) : Effect.succeed(value),
        { stage: "extend" },
      ),
  });

const leftBehind = Effect.gen(function* () {
  return {
    child: yield* Actions.call(TranscriptApi.actions.session, { session: CHILD }),
    pairs: yield* Effect.scoped(
      Effect.flatMap(Actions.subscribe(SessionsApi.actions.children, {}), Stream.runHead),
    ),
    jobs: (yield* jobsOf(R1)).jobs,
    parent: yield* Actions.call(SessionsApi.actions.parent, { session: CHILD }),
  };
});

describe("a child spawned while its parent is deleted", () => {
  it.effect(
    "is deleted again and spawn fails with the no-parent message, after the parent's delete finished",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const gate = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawn = yield* Effect.forkChild(
              failureMessage(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: CHILD })),
            );
            yield* Deferred.await(gate.reached);
            yield* archive(R1);
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: R1 });
            yield* Deferred.succeed(gate.release, undefined);
            return { deleted, message: yield* Fiber.join(spawn), left: yield* leftBehind };
          }),
          { loop: holdingCreate(gate) },
        );
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.message).toBe(noParent);
        expect(seen.left).toStrictEqual({
          child: null,
          pairs: Option.some([]),
          jobs: [],
          parent: null,
        });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is deleted again and spawn fails with the no-parent message, while the parent's delete still runs its deleted handlers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const created = yield* makeGate;
        const held = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawn = yield* Effect.forkChild(
              failureMessage(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: CHILD })),
            );
            yield* Deferred.await(created.reached);
            yield* archive(R1);
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: R1 }),
            );
            yield* Deferred.await(held.reached);
            yield* Deferred.succeed(created.release, undefined);
            const message = yield* Fiber.join(spawn);
            const left = yield* leftBehind;
            yield* Deferred.succeed(held.release, undefined);
            return { message, left, deleted: yield* Fiber.join(deleting) };
          }),
          { loop: holdingCreate(created), more: [holdingDelete(held)] },
        );
        expect(seen.message).toBe(noParent);
        expect(seen.left).toStrictEqual({
          child: null,
          pairs: Option.some([]),
          jobs: [],
          parent: null,
        });
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails spawn with the no-parent message and leaves nothing when the parent's delete deletes the child after the job was accepted and before the prompt is sent",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const start = yield* makeGate;
        const send = yield* makeGate;
        const childDelete = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawn = yield* Effect.forkChild(
              failureMessage(
                spawnDirectly({
                  prompt: "Say ok",
                  cwd: dir,
                  session: R1,
                  id: CHILD,
                }),
              ),
            );
            yield* Deferred.await(start.reached);
            yield* archive(R1);
            yield* Deferred.succeed(start.release, undefined);
            yield* Deferred.await(send.reached);
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: R1 }),
            );
            yield* Deferred.await(childDelete.reached);
            yield* Deferred.succeed(send.release, undefined);
            yield* Deferred.succeed(childDelete.release, undefined);
            const message = yield* Fiber.join(spawn);
            return {
              message,
              deleted: yield* Fiber.join(deleting),
              left: yield* leftBehind,
            };
          }),
          {
            jobs: holdingStart(start),
            loop: holdingSend(send),
            more: [holdingChildDelete(childDelete)],
          },
        );
        expect(seen.message).toBe(noParent);
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.left).toStrictEqual({
          child: null,
          pairs: Option.some([]),
          jobs: [],
          parent: null,
        });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is deleted when pico starts again with its prompt not delivered and its parent gone, and gets no model request",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const stopping: typeof jobs = {
          ...jobs,
          setup: () =>
            Effect.map(jobs.setup(), (handlers) => ({
              ...handlers,
              start: {
                run: (input, call) =>
                  call.by === "pico/sessions"
                    ? ActionFailed.failed("pico/jobs is stopping")
                    : handlers.start.run(input, call),
              },
            })),
        };
        const stopped = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* failureMessage(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: CHILD }),
            );
            return yield* Actions.call(SessionsApi.actions.parent, { session: CHILD });
          }),
          { jobs: stopping },
        );
        expect(stopped).toBe(R1);
        yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* archive(R1);
            yield* Actions.call(LoopApi.actions.delete, { session: R1 });
          }),
          { sessions: false },
        );
        const models = yield* scriptedModels;
        const left = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* eventually(leftBehind, ({ child }) => child === null);
            return yield* leftBehind;
          }),
        );
        expect(left).toStrictEqual({ child: null, pairs: Option.some([]), jobs: [], parent: null });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails spawn with the no-parent message and sends no prompt when pico/jobs refuses the start because the parent's delete began",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const start = yield* makeGate;
        const parentDelete = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawn = yield* Effect.forkChild(
              failureMessage(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: CHILD })),
            );
            yield* Deferred.await(start.reached);
            yield* archive(R1);
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: R1 }),
            );
            yield* Deferred.await(parentDelete.reached);
            yield* Deferred.succeed(start.release, undefined);
            const message = yield* Fiber.join(spawn);
            yield* Deferred.succeed(parentDelete.release, undefined);
            return { message, deleted: yield* Fiber.join(deleting), left: yield* leftBehind };
          }),
          { jobs: holdingStart(start), more: [holdingDelete(parentDelete)] },
        );
        expect(seen.message).toBe(noParent);
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.left).toStrictEqual({
          child: null,
          pairs: Option.some([]),
          jobs: [],
          parent: null,
        });
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("is made and answered Spawned when the parent is archived but not deleted", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const gate = yield* makeGate;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawn = yield* Effect.forkChild(
            spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: CHILD }),
          );
          yield* Deferred.await(gate.reached);
          yield* archive(R1);
          yield* Deferred.succeed(gate.release, undefined);
          return { spawned: yield* Fiber.join(spawn), left: yield* leftBehind };
        }),
        { loop: holdingCreate(gate) },
      );
      expect(seen.spawned).toStrictEqual({ _tag: "Spawned", session: CHILD });
      expect(seen.left.child).not.toBeNull();
      expect(seen.left.parent).toBe(R1);
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
