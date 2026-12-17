import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import { Actions, Hooks, KernelApi } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  readAll,
  reply,
  runEnds,
  S1,
  scriptedModels,
  settle,
  shown,
  text,
  until,
  user,
} from "../test/loop.ts";

const { archive, create, send, interrupt } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("interrupt", () => {
  it.effect(
    "ends the open run as Interrupted and ends its model request; no model-result follows, and a second interrupt answers Idle",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const request = yield* nextRequest(models);
            const interrupted = yield* Actions.call(interrupt, { session: S1 });
            yield* Deferred.await(request.interrupted);
            yield* reply(request, text("先看一下电源"));
            const again = yield* Actions.call(interrupt, { session: S1 });
            return { interrupted, again, entries: yield* readAll(S1) };
          }),
        );
        expect(shown(seen.entries).slice(1)).toStrictEqual([
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
          { kind: "run-end", key: null, data: { _tag: "Interrupted" } },
        ]);
        expect(seen.interrupted).toStrictEqual({ _tag: "Interrupted", seq: seen.entries[3]?.seq });
        expect(seen.again).toStrictEqual({ _tag: "Idle" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts no run for an input sent during the interrupted run; the next send starts one with every input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
            yield* Actions.call(interrupt, { session: S1 });
            const interrupted = kinds(yield* readAll(S1));
            yield* Actions.call(send, { session: S1, id: I3, text: "还是先看打印机" });
            const next = yield* answer(models, text("好的"));
            return { interrupted, next: next.input, entries: yield* until(S1, runEnds(2)) };
          }),
        );
        expect(seen.interrupted).toStrictEqual(["model", "input", "run-start", "input", "run-end"]);
        expect(kinds(seen.entries).slice(5)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          user("算了，查下墨盒"),
          user("还是先看打印机"),
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("delete", () => {
  it.effect(
    "answers NotArchived and deletes nothing for a session that is not archived; once archive ends the model request, deletes the session, then answers NotFound",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const request = yield* nextRequest(models);
            const refused = yield* Actions.call(remove, { session: S1 });
            const kept = kinds(yield* readAll(S1));
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* Deferred.await(request.interrupted);
            const deleted = yield* Actions.call(remove, { session: S1 });
            return {
              refused,
              kept,
              deleted,
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
              again: yield* Actions.call(remove, { session: S1 }),
            };
          }),
        );
        expect(seen).toStrictEqual({
          refused: { _tag: "NotArchived" },
          kept: ["model", "input", "run-start"],
          deleted: { _tag: "Deleted" },
          session: null,
          again: { _tag: "NotFound" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("ends a run that a send starts while the delete is under way before it answers", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const paused = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const holdTranscriptDelete = () =>
        Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            value.call.action === TranscriptApi.actions.delete.name
              ? Effect.as(
                  Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                  value,
                )
              : Effect.succeed(value),
          { stage: "extend" },
        );
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleting = yield* Effect.forkChild(
            Effect.map(Actions.call(remove, { session: S1 }), (deleted) => ({
              deleted,
              requestWhenAnswered: models.inFlight.includes(S1),
            })),
          );
          yield* Deferred.await(paused);
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* nextRequest(models);
          yield* Deferred.succeed(gate, undefined);
          return {
            ...(yield* Fiber.join(deleting)),
            session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
          };
        }),
        holdTranscriptDelete,
      );
      expect(seen).toStrictEqual({
        deleted: { _tag: "Deleted" },
        requestWhenAnswered: false,
        session: null,
      });
    }).pipe(Effect.scoped),
  );
});

describe("a session pico/transcript deletes before its run reads the session's cwd", () => {
  it.effect("ends the run quietly: no hook runs, no model request, no error logged", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const paused = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const hooks: Array<string> = [];
      const errors: Array<unknown> = [];
      const holdSessionLookup = () =>
        Effect.andThen(
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              value.call.action === TranscriptApi.actions.session.name &&
              value.call.by === LoopApi.name
                ? Effect.as(
                    Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                    value,
                  )
                : Effect.succeed(value),
            { stage: "extend" },
          ),
          Effect.andThen(
            Hooks.on(
              LoopApi.hooks.request,
              (value) =>
                Effect.sync(() => {
                  hooks.push("request");
                  return value;
                }),
              { stage: "extend" },
            ),
            Hooks.on(
              LoopApi.hooks["tool-call"],
              (value) =>
                Effect.sync(() => {
                  hooks.push("tool-call");
                  return value;
                }),
              { stage: "extend" },
            ),
          ),
        );
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* Deferred.await(paused);
          const deleted = yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
          yield* Deferred.succeed(gate, undefined);
          yield* settle;
          return { deleted, interrupted: yield* Actions.call(interrupt, { session: S1 }) };
        }),
        holdSessionLookup,
      ).pipe(
        Effect.provide(
          Logger.layer([
            Logger.make<unknown, void>(({ logLevel, message }) => {
              if (logLevel === "Error" || logLevel === "Fatal") errors.push(message);
            }),
          ]),
        ),
      );
      expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
      expect(seen.interrupted).toStrictEqual({ _tag: "Idle" });
      expect(hooks).toStrictEqual([]);
      expect(models.seen).toHaveLength(0);
      expect(errors).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("a model request that holds on through an interrupt", () => {
  const held = Effect.gen(function* () {
    const models = yield* scriptedModels;
    models.stubborn.add(S1);
    return models;
  });
  const holdFirstRun = (models: Effect.Success<typeof held>) =>
    Effect.gen(function* () {
      yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
      yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
      const first = yield* nextRequest(models);
      const firstStop = yield* Effect.forkChild(Actions.call(interrupt, { session: S1 }));
      yield* until(S1, runEnds(1));
      yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
      return { first, firstStop };
    });

  it.effect(
    "keeps a third run from calling the model until it ends, though the run between them was interrupted",
    () =>
      Effect.gen(function* () {
        const models = yield* held;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            const { first, firstStop } = yield* holdFirstRun(models);
            const secondStop = yield* Effect.forkChild(Actions.call(interrupt, { session: S1 }));
            yield* until(S1, runEnds(2));
            yield* Actions.call(send, { session: S1, id: I3, text: "还是不行" });
            yield* settle;
            const requestsWhileHeld = models.seen.length;
            yield* reply(first, text("too late"));
            const stops = [yield* Fiber.join(firstStop), yield* Fiber.join(secondStop)];
            const third = yield* nextRequest(models);
            yield* reply(third, text("先看一下电源"));
            return {
              requestsWhileHeld,
              stops: stops.map(({ _tag }) => _tag),
              messages: third.input.messages,
              entries: kinds(yield* until(S1, runEnds(3))),
            };
          }),
        );
        expect(seen).toStrictEqual({
          requestsWhileHeld: 1,
          stops: ["Interrupted", "Interrupted"],
          messages: [user("打印机打印不了"), user("算了，查下墨盒"), user("还是不行")],
          entries: [
            "model",
            "input",
            "run-start",
            "run-end",
            "input",
            "run-start",
            "run-end",
            "input",
            "run-start",
            "model-result",
            "run-end",
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a later interrupt from answering Idle until it ends", () =>
    Effect.gen(function* () {
      const models = yield* held;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          const first = yield* nextRequest(models);
          const firstStop = yield* Effect.forkChild(Actions.call(interrupt, { session: S1 }));
          yield* until(S1, runEnds(1));
          const secondStop = yield* Effect.forkChild(
            Effect.map(Actions.call(interrupt, { session: S1 }), (stopped) => ({
              stopped,
              heldWhenAnswered: models.inFlight.includes(S1),
            })),
          );
          yield* settle;
          yield* reply(first, text("too late"));
          yield* Fiber.join(firstStop);
          return yield* Fiber.join(secondStop);
        }),
      );
      expect(seen).toStrictEqual({ stopped: { _tag: "Idle" }, heldWhenAnswered: false });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps an interrupt during an archive from answering Idle until it ends", () =>
    Effect.gen(function* () {
      const models = yield* held;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          const first = yield* nextRequest(models);
          const archiving = yield* Effect.forkChild(
            Actions.call(archive, { session: S1, archived: true }),
          );
          yield* settle;
          const stopping = yield* Effect.forkChild(
            Effect.map(Actions.call(interrupt, { session: S1 }), (stopped) => ({
              stopped,
              heldWhenAnswered: models.inFlight.includes(S1),
            })),
          );
          yield* settle;
          yield* reply(first, text("too late"));
          yield* Fiber.join(archiving);
          return yield* Fiber.join(stopping);
        }),
      );
      expect(seen).toStrictEqual({ stopped: { _tag: "Idle" }, heldWhenAnswered: false });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps an interrupt during a delete from answering Idle until the run a send started during the delete ends",
    () =>
      Effect.gen(function* () {
        const models = yield* held;
        const paused = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleting = yield* Effect.forkChild(Actions.call(remove, { session: S1 }));
            yield* Deferred.await(paused);
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const first = yield* nextRequest(models);
            yield* Deferred.succeed(gate, undefined);
            yield* until(S1, (entries) => entries.length === 0);
            const stopping = yield* Effect.forkChild(
              Effect.map(Actions.call(interrupt, { session: S1 }), (stopped) => ({
                stopped,
                heldWhenAnswered: models.inFlight.includes(S1),
              })),
            );
            yield* settle;
            yield* reply(first, text("too late"));
            yield* Fiber.join(deleting);
            return yield* Fiber.join(stopping);
          }),
          () =>
            Hooks.on(
              KernelApi.hooks["action-call"],
              (value) =>
                value.call.action === TranscriptApi.actions.delete.name
                  ? Effect.as(
                      Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                      value,
                    )
                  : Effect.succeed(value),
              { stage: "extend" },
            ),
        );
        expect(seen).toStrictEqual({ stopped: { _tag: "Idle" }, heldWhenAnswered: false });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps archive from answering until it ends, though a later run waits behind it", () =>
    Effect.gen(function* () {
      const models = yield* held;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          const { first, firstStop } = yield* holdFirstRun(models);
          const archiving = yield* Effect.forkChild(
            Effect.map(Actions.call(archive, { session: S1, archived: true }), (archived) => ({
              archived: archived._tag,
              heldWhenAnswered: models.inFlight.includes(S1),
            })),
          );
          yield* settle;
          yield* reply(first, text("too late"));
          yield* Fiber.join(firstStop);
          return {
            ...(yield* Fiber.join(archiving)),
            deleted: yield* Actions.call(remove, { session: S1 }),
            session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
            requests: models.seen.length,
          };
        }),
      );
      expect(seen).toStrictEqual({
        archived: "Archived",
        heldWhenAnswered: false,
        deleted: { _tag: "Deleted" },
        session: null,
        requests: 1,
      });
    }).pipe(Effect.scoped),
  );
});
