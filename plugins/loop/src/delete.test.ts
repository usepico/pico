import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi, Seq } from "@usepico/transcript/api";
import {
  asUi,
  fable,
  holdingTranscript,
  I1,
  I2,
  readAll,
  S1,
  scriptedModels,
  settle,
  tempDir,
} from "../test/loop.ts";

const { archive, create, notify, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("two deletes of one session", () => {
  it.effect(
    "share one run of the deleted hook: the second waits for the first and fails as it does, and a later delete deletes the session",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const paused = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const runs = { count: 0 };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const failure = Effect.map(
              Effect.flip(
                Effect.andThen(
                  Actions.call(remove, { session: S1 }),
                  Effect.die("the delete answered"),
                ),
              ),
              (failed) => failed.reason.message,
            );
            const first = yield* Effect.forkChild(failure);
            yield* Deferred.await(paused);
            const second = yield* Effect.forkChild(failure);
            yield* settle;
            yield* Deferred.succeed(gate, undefined);
            const failures = [yield* Fiber.join(first), yield* Fiber.join(second)];
            const runsBoth = runs.count;
            return {
              failures,
              runsBoth,
              later: yield* Actions.call(remove, { session: S1 }),
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
            };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.deleted,
                (value) =>
                  Effect.suspend(() => {
                    runs.count += 1;
                    return runs.count === 1
                      ? Effect.andThen(
                          Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                          Effect.fail("disk full"),
                        )
                      : Effect.succeed(value);
                  }),
                { stage: "extend" },
              ),
          },
        );
        const message = `pico/loop kept session ${S1}: the hook pico/loop/deleted failed, because the handler of test/ui failed; the details are in pico's log. Delete it again to retry, or turn test/ui off in pico.toml to delete the session without that plugin's cleanup.`;
        expect(seen).toStrictEqual({
          failures: [message, message],
          runsBoth: 1,
          later: { _tag: "Deleted" },
          session: null,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "go on when the first caller stops waiting: a send meanwhile answers NoSession, and the second delete waits for the first and answers Deleted",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const paused = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const runs = { count: 0 };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const first = yield* Effect.forkChild(Actions.call(remove, { session: S1 }));
            yield* Deferred.await(paused);
            yield* Fiber.interrupt(first);
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const second = yield* Effect.forkChild(Actions.call(remove, { session: S1 }));
            yield* settle;
            yield* Deferred.succeed(gate, undefined);
            return {
              sent,
              second: yield* Fiber.join(second),
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
              runs: runs.count,
              requests: models.seen.length,
            };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.deleted,
                (value) =>
                  Effect.as(
                    Effect.andThen(
                      Effect.sync(() => {
                        runs.count += 1;
                      }),
                      Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                    ),
                    value,
                  ),
                { stage: "extend" },
              ),
          },
        );
        expect(seen).toStrictEqual({
          sent: { _tag: "NoSession" },
          second: { _tag: "Deleted" },
          session: null,
          runs: 1,
          requests: 0,
        });
      }).pipe(Effect.scoped),
  );
});

describe("a deleted handler that fails", () => {
  it.effect(
    "fails the delete, which names the plugin and keeps the session taking no send or archive, also after a restart; the next delete runs the handlers again, which can still read the session's entries, and deletes it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const read: Array<ReadonlyArray<string>> = [];
        const failOnce = () =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (value) =>
              Effect.flatMap(readAll(value.session), (entries) => {
                read.push(kinds(entries));
                return read.length === 1 ? Effect.fail("disk full") : Effect.succeed(value);
              }),
            { stage: "extend" },
          );
        const before = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const failed = yield* Effect.flip(
              Effect.andThen(Actions.call(remove, { session: S1 }), Effect.die("it answered")),
            );
            return {
              failed: failed.reason.message,
              sent: yield* Actions.call(send, { session: S1, id: I1, text: "hi" }),
              unarchived: yield* Actions.call(archive, { session: S1, archived: false }),
              noticed: (yield* Actions.call(notify, {
                session: S1,
                id: I2,
                text: "fyi",
                start: Seq.make(0),
              }))._tag,
            };
          }),
          { dir, more: failOnce },
        );
        const models = yield* scriptedModels;
        const after = yield* asUi(
          models,
          Effect.gen(function* () {
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const kept = kinds(yield* readAll(S1));
            return {
              sent,
              kept,
              deleted: yield* Actions.call(remove, { session: S1 }),
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
            };
          }),
          { dir, more: failOnce },
        );
        expect(before).toStrictEqual({
          failed: `pico/loop kept session ${S1}: the hook pico/loop/deleted failed, because the handler of test/ui failed; the details are in pico's log. Delete it again to retry, or turn test/ui off in pico.toml to delete the session without that plugin's cleanup.`,
          sent: { _tag: "NoSession" },
          unarchived: { _tag: "NoSession" },
          noticed: "Held",
        });
        expect(after).toStrictEqual({
          sent: { _tag: "NoSession" },
          kept: ["model", "archive", "archive", "input"],
          deleted: { _tag: "Deleted" },
          session: null,
        });
        expect(read).toStrictEqual([after.kept.slice(0, -1), after.kept]);
        expect(models.seen).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});

describe("a delete whose caller stops waiting just after the deleting mark is written", () => {
  it.effect("still runs the deleted hook", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const ran = yield* Deferred.make<void>();
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleting = yield* Effect.forkScoped(Actions.call(remove, { session: S1 }));
          yield* Deferred.await(reached);
          yield* Effect.forkScoped(Fiber.interrupt(deleting));
          yield* settle;
          yield* Deferred.succeed(release, undefined);
          return yield* Effect.raceFirst(
            Effect.as(Deferred.await(ran), "ran"),
            Effect.as(Effect.repeat(settle, { times: 10 }), "never"),
          );
        }),
        {
          more: () =>
            Hooks.on(
              LoopApi.hooks.deleted,
              (value) => Effect.as(Deferred.succeed(ran, undefined), value),
              { stage: "extend" },
            ),
          transcript: holdingTranscript((data) => data.deleting === true, reached, release),
        },
      );
      expect(seen).toBe("ran");
    }).pipe(Effect.scoped),
  );
});
