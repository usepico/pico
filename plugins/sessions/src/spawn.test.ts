import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import type * as Kernel from "@usepico/kernel";
import { loop } from "@usepico/loop";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  archive,
  type Gate,
  makeGate,
  asUi,
  create,
  failureMessage,
  inputsFrom,
  jobsOf,
  nope,
  opus,
  R1,
  R2,
  readAll,
  runEnds,
  scriptedModels,
  spawnDirectly,
  spawnedRecorder,
  spawnVia,
  started,
  tempDir,
  untilSleeping,
  text,
  until,
} from "../test/sessions.ts";

const other = { provider: "anthropic", model: "claude-sonnet-9" } as const;

const subAgent =
  '# Sub-agent\nA parent session started you to do one part of its work. Messages after a [from pico/sessions] line come from the parent; the first one is its brief. Other messages come from the person using pico. Where these instructions say "the user", read "the parent session". Every reply that ends your turn reaches the parent as part of your report, so write it as the report the brief asks for. To ask the parent something, end your reply with the question. When you start a job, wait for it to end before your final reply.';

const project = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${dir}/project`);
    return `${dir}/project`;
  }).pipe(Effect.provide(BunFileSystem.layer));

describe("session_spawn", () => {
  it.effect(
    "answers at once with the child's id and a running job, the child works on the prompt with the parent's model and the sub-agent part, and its final reply reaches the parent as one notice that opens a run",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* project(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* TestClock.setTime(Date.UTC(2026, 0, 1));
            yield* started(R1, cwd);
            const {
              child,
              result,
              request: parentFirst,
            } = yield* spawnVia(models, R1, { prompt: "Reply with the word ok", cwd });
            if (child === undefined) return yield* Effect.die("no child");
            const listed = yield* jobsOf(R1);
            yield* answer(models, R1, text("等它的报告"));
            yield* until(R1, runEnds(1));
            const childFirst = yield* answer(models, child, text("ok"));
            const reported = yield* answer(models, R1, text("好"));
            const parent = yield* until(R1, runEnds(2));
            return {
              child,
              result,
              listed,
              childFirst: childFirst.input,
              reported: reported.input,
              parentFirst: parentFirst.input,
              parent,
              childEntries: yield* readAll(child),
              model: yield* Actions.call(LoopApi.actions.model, { session: child }),
            };
          }),
          { base: true },
        );
        const { child } = seen;
        expect(child.slice(0, 10)).toBe("01KDVDNA00");
        expect(seen.result).toMatchObject({
          failed: false,
          action: "pico/sessions/spawn",
          output: { _tag: "Spawned", session: child },
        });
        const [job] = seen.listed.jobs;
        expect(seen.listed.jobs).toHaveLength(1);
        expect(job).toMatchObject({ state: "running", owner: "pico/sessions", title: child });
        expect(seen.listed.text).toContain(`running  pico/sessions "${child}"`);
        expect(seen.model).toStrictEqual({ model: opus });
        expect(seen.childFirst.model).toStrictEqual(opus);
        expect(seen.childFirst.system).toHaveLength(2);
        expect(seen.childFirst.system?.[0]).toContain(`# Environment\nWorking directory: ${cwd}`);
        expect(seen.childFirst.system?.[1]).toBe(subAgent);
        expect(seen.parentFirst.system).toHaveLength(1);
        expect(seen.childFirst.messages).toStrictEqual([
          {
            role: "user",
            parts: [{ type: "text", text: "[from pico/sessions]\nReply with the word ok" }],
          },
        ]);
        const report = `"${child}" done (pico/sessions, job ${job?.id})\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nok`;
        expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
          { key: job?.id, text: report },
        ]);
        expect(inputsFrom(seen.childEntries, "pico/sessions")).toStrictEqual([
          { key: job?.id, text: "[from pico/sessions]\nReply with the word ok" },
        ]);
        expect(seen.reported.messages.at(-1)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: `[from pico/jobs]\n${report}` }],
        });
      }).pipe(Effect.scoped),
  );
});

const ID = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TX");

const handling = (plugin: string, handler: Effect.Effect<void, string>) =>
  Plugin.define(Plugin.api(plugin as "acme/handling", {}), {
    setup: () =>
      Hooks.on(SessionsApi.hooks.spawned, (value) => Effect.as(handler, value), {
        stage: "extend",
        ...(plugin === "acme/slow" ? { timeout: Duration.millis(50) } : {}),
      }),
  });

// acme/deleter archives and deletes the parent in its spawned handler. With a gate, the delete is
// held in its deleted handler until the gate opens, and the spawned handler returns once the delete
// has started.
const deleter = (gate?: Gate) =>
  Plugin.define(Plugin.api("acme/deleter", {}), {
    requires: [LoopApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          SessionsApi.hooks.spawned,
          (value) =>
            Effect.gen(function* () {
              yield* archive(R1);
              const deleting = Actions.call(LoopApi.actions.delete, { session: R1 });
              if (gate === undefined) yield* deleting;
              else {
                yield* Effect.forkDetach(deleting);
                yield* Deferred.await(gate.reached);
              }
              return value;
            }),
          { stage: "extend" },
        );
        if (gate !== undefined)
          yield* Hooks.on(
            LoopApi.hooks.deleted,
            (value) =>
              Effect.as(
                Effect.andThen(
                  Deferred.succeed(gate.reached, undefined),
                  Deferred.await(gate.release),
                ),
                value,
              ),
            { stage: "extend", timeout: Duration.minutes(2) },
          );
      }),
  });

type Definition = Kernel.Enabled["definition"];
type Handler = (input: never, call: never) => Effect.Effect<unknown, unknown, never>;

// Once the gated delete has started, the next pico/loop/model answer is followed by the end of that
// delete, so the delete finishes between two reads of the parent.
const finishingDeleteAfterModel = (gate: Gate): Definition => ({
  ...loop,
  setup: () =>
    Effect.map(loop.setup(), (result) => {
      const handlers = result as unknown as Readonly<Record<string, { readonly run: Handler }>>;
      const own = handlers["model"];
      if (own === undefined) throw new Error("pico/loop has no action model");
      const run: Handler = (input, call) =>
        Effect.tap(
          own.run(input, call),
          () =>
            Effect.gen(function* () {
              if (!(yield* Deferred.isDone(gate.reached))) return;
              yield* Deferred.succeed(gate.release, undefined);
              while ((yield* Actions.call(TranscriptApi.actions.session, { session: R1 })) !== null)
                yield* Effect.yieldNow;
            }) as unknown as Effect.Effect<void>,
        );
      return { ...handlers, model: { ...own, run } };
    }),
});

const nothingMade = Effect.gen(function* () {
  return {
    sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).map(({ id }) => id),
    jobs: (yield* jobsOf(R1)).jobs,
    parent: yield* Actions.call(SessionsApi.actions.parent, { session: ID }),
  };
});

describe("pico/sessions/spawn", () => {
  it.effect(
    "runs the spawned hook once, before the child exists, and the child then has the id, the cwd and the model the caller chose",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = spawnedRecorder();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({
              prompt: "Say ok",
              cwd: dir,
              session: R1,
              id: ID,
              model: other,
            });
            const request = yield* models.next(ID);
            return {
              spawned,
              request: request.input,
              own: yield* Actions.call(LoopApi.actions.model, { session: ID }),
            };
          }),
          { more: [recorder.definition] },
        );
        expect(seen.spawned).toStrictEqual({ _tag: "Spawned", session: ID });
        expect(recorder.spawned).toStrictEqual([{ parent: R1, child: ID, existed: false }]);
        expect(seen.request.model).toStrictEqual(other);
        expect(seen.own).toStrictEqual({ model: other });
      }).pipe(Effect.scoped),
  );

  it.effect("gives the child the parent's model when none is given", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
          if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
          return (yield* models.next(spawned.session)).input.model;
        }),
      );
      expect(seen).toStrictEqual(opus);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the message of pico/models/check for a model pico does not have, and creates nothing and runs no hook",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = spawnedRecorder();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const message = yield* failureMessage(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID, model: nope }),
            );
            return { message, made: yield* nothingMade };
          }),
          { more: [recorder.definition] },
        );
        expect(seen.message).toBe("anthropic has no model claude-nope");
        expect(seen.made).toStrictEqual({ sessions: [R1], jobs: [], parent: null });
        expect(recorder.spawned).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails naming the plugin when a handler of the hook fails, creates no session, job or child, and spawns once the handler stops failing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        let failing = true;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawn = spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID });
            const failed = yield* failureMessage(spawn);
            const made = yield* nothingMade;
            failing = false;
            const again = yield* spawn;
            return { failed, made, again };
          }),
          {
            more: [
              handling(
                "acme/refusing",
                Effect.suspend(() => (failing ? Effect.fail("disk full") : Effect.void)),
              ),
            ],
          },
        );
        expect(seen.failed).toContain("acme/refusing");
        expect(seen.made).toStrictEqual({ sessions: [R1], jobs: [], parent: null });
        expect(seen.again).toStrictEqual({ _tag: "Spawned", session: ID });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the no-parent message, creating nothing, when the parent was deleted while the hook ran",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const message = yield* failureMessage(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID }),
            );
            const all = yield* Actions.call(TranscriptApi.actions.list, {});
            return { message, sessions: all.map(({ id }) => id) };
          }),
          { more: [deleter()] },
        );
        expect(seen).toStrictEqual({
          message: `no session of pico/loop has the id ${R1}`,
          sessions: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the no-parent message, creating nothing, when a delete of the parent has started and a plugin holds it open",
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
            const message = yield* failureMessage(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID }),
            );
            const made = yield* nothingMade;
            yield* Deferred.succeed(gate.release, undefined);
            return { message, made };
          }),
          { more: [deleter(gate)] },
        );
        expect(seen.message).toBe(`no session of pico/loop has the id ${R1}`);
        expect(seen.made.sessions).toStrictEqual([R1]);
        expect(seen.made.jobs).toStrictEqual([]);
        expect(seen.made.parent).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the no-parent message, creating nothing, when a delete of the parent that has started finishes between the two reads of the parent",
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
            const message = yield* failureMessage(
              spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID }),
            );
            const all = yield* Actions.call(TranscriptApi.actions.list, {});
            const childWasMade = yield* Actions.call(TranscriptApi.actions["was-deleted"], {
              session: ID,
            });
            return { message, sessions: all.map(({ id }) => id), childWasMade };
          }),
          { more: [deleter(gate)], loop: finishingDeleteAfterModel(gate) },
        );
        expect(seen).toStrictEqual({
          message: `no session of pico/loop has the id ${R1}`,
          sessions: [],
          childWasMade: false,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("fails naming a handler that runs past its timeout", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawn = yield* Effect.forkChild(
            failureMessage(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID })),
          );
          yield* untilSleeping(50);
          yield* TestClock.adjust("1 second");
          const message = yield* Fiber.join(spawn);
          return { message, made: yield* nothingMade };
        }),
        { more: [handling("acme/slow", Effect.never)] },
      );
      expect(seen.message).toContain("acme/slow");
      expect(seen.made).toStrictEqual({ sessions: [R1], jobs: [], parent: null });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Exists for an id that is a session and Deleted for one that was, and neither runs the hook, creates a child or sends a message",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = spawnedRecorder();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* create(R2, dir);
            const exists = yield* spawnDirectly({
              prompt: "Say ok",
              cwd: dir,
              session: R1,
              id: R2,
            });
            yield* archive(R2);
            yield* Actions.call(LoopApi.actions.delete, { session: R2 });
            const deleted = yield* spawnDirectly({
              prompt: "Say ok",
              cwd: dir,
              session: R1,
              id: R2,
            });
            return {
              exists,
              deleted,
              parent: yield* Actions.call(SessionsApi.actions.parent, { session: R2 }),
              jobs: (yield* jobsOf(R1)).jobs,
              sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).map(({ id }) => id),
            };
          }),
          { more: [recorder.definition] },
        );
        expect(seen.exists).toStrictEqual({ _tag: "Exists", session: R2 });
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted", session: R2 });
        expect(seen.parent).toBeNull();
        expect(seen.jobs).toStrictEqual([]);
        expect(seen.sessions).toStrictEqual([R1]);
        expect(recorder.spawned).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers CwdNotFound before it runs the hook or creates anything", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const recorder = spawnedRecorder();
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const missing = `${dir}/missing`;
          return {
            relative: yield* spawnDirectly({ prompt: "x", cwd: "plugins", session: R1 }),
            missing: yield* spawnDirectly({ prompt: "x", cwd: missing, session: R1 }),
            file: yield* spawnDirectly({
              prompt: "x",
              cwd: `${dir}/sessions/sessions.db`,
              session: R1,
            }),
            made: yield* nothingMade,
          };
        }),
        { more: [recorder.definition] },
      );
      expect(seen.relative).toStrictEqual({ _tag: "CwdNotFound", cwd: "plugins" });
      expect(seen.missing._tag).toBe("CwdNotFound");
      expect(seen.file._tag).toBe("CwdNotFound");
      expect(seen.made.sessions).toStrictEqual([R1]);
      expect(recorder.spawned).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("fails for a parent that does not exist, creating nothing", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const message = yield* failureMessage(
            spawnDirectly({ prompt: "x", cwd: dir, session: R1, id: ID }),
          );
          return {
            message,
            sessions: yield* Actions.call(TranscriptApi.actions.list, {}),
          };
        }),
      );
      expect(seen.message).toBe(`no session of pico/loop has the id ${R1}`);
      expect(seen.sessions).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Exists or Deleted when create finds the id taken after the checks, and makes no child of that session, no job and no input",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const answers = ["Exists", "Deleted"] as const;
        const racing = (tag: (typeof answers)[number]): typeof loop => ({
          ...loop,
          setup: () =>
            Effect.map(loop.setup(), (handlers) => ({
              ...handlers,
              create: {
                run: (input, call) =>
                  input.id === ID
                    ? Effect.succeed({ _tag: tag })
                    : handlers.create.run(input, call),
              },
            })),
        });
        for (const tag of answers) {
          const seen = yield* asUi(
            yield* tempDir,
            yield* scriptedModels,
            Effect.gen(function* () {
              yield* create(R1, dir);
              const spawned = yield* spawnDirectly({
                prompt: "Say ok",
                cwd: dir,
                session: R1,
                id: ID,
              });
              return { spawned, made: yield* nothingMade };
            }),
            { loop: racing(tag) },
          );
          expect(seen.spawned).toStrictEqual({ _tag: tag, session: ID });
          expect(seen.made).toStrictEqual({ sessions: [R1], jobs: [], parent: null });
        }
      }).pipe(Effect.scoped),
  );

  it.effect("waits for a handler of the hook that takes 8 seconds, and spawns", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawn = yield* Effect.forkChild(
            spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1, id: ID }),
          );
          yield* untilSleeping(8000);
          yield* TestClock.adjust("8 seconds");
          return yield* Fiber.join(spawn);
        }),
        { more: [handling("acme/waiting", Effect.sleep("8 seconds"))] },
      );
      expect(seen).toStrictEqual({ _tag: "Spawned", session: ID });
    }).pipe(Effect.scoped),
  );
});
