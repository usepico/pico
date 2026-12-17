import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actions, Hooks } from "@usepico/kernel-api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  readAll,
  runEnds,
  S1,
  scriptedModels,
  settle,
  shown,
  text,
  until,
} from "../test/loop.ts";

const { archive, create, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("delete of an archived session", () => {
  it.effect("runs the deleted hook while the session's entries can still be read", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const read: Array<ReadonlyArray<string>> = [];
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(archive, { session: S1, archived: true });
          return yield* Actions.call(remove, { session: S1 });
        }),
        () =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (value) =>
              Effect.map(readAll(value.session), (entries) => {
                read.push(kinds(entries));
                return value;
              }),
            { stage: "extend" },
          ),
      );
      expect(seen).toStrictEqual({ _tag: "Deleted" });
      expect(read).toStrictEqual([["model", "archive", "archive"]]);
    }).pipe(Effect.scoped),
  );
});

describe("a send, an archive and a delete of one session", () => {
  it.effect(
    "answers NoSession to a send and to an archive while a delete is under way, and starts no run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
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
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const unarchived = yield* Actions.call(archive, { session: S1, archived: false });
            const during = kinds(yield* readAll(S1));
            yield* Deferred.succeed(gate, undefined);
            return {
              sent,
              unarchived,
              during,
              deleted: yield* Fiber.join(deleting),
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
              requests: models.seen.length,
            };
          }),
          () =>
            Hooks.on(
              LoopApi.hooks.deleted,
              (value) =>
                Effect.as(
                  Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                  value,
                ),
              { stage: "extend" },
            ),
        );
        expect(seen).toStrictEqual({
          sent: { _tag: "NoSession" },
          unarchived: { _tag: "NoSession" },
          during: ["model", "archive", "archive"],
          deleted: { _tag: "Deleted" },
          session: null,
          requests: 0,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a send waiting until the archived hook of an archive returns; the send then unarchives the session",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const paused = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const archiving = yield* Effect.forkChild(
              Actions.call(archive, { session: S1, archived: true }),
            );
            yield* Deferred.await(paused);
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" }),
            );
            yield* settle;
            const waiting = sending.pollUnsafe() === undefined;
            yield* Deferred.succeed(gate, undefined);
            yield* Fiber.join(archiving);
            yield* Fiber.join(sending);
            yield* answer(models, text("先看一下电源"));
            return { waiting, entries: shown(yield* until(S1, runEnds(1))) };
          }),
          () =>
            Hooks.on(
              LoopApi.hooks.archived,
              (value) =>
                value.archived
                  ? Effect.as(
                      Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                      value,
                    )
                  : Effect.succeed(value),
              { stage: "extend" },
            ),
        );
        expect(seen.waiting).toBe(true);
        expect(seen.entries.slice(1, 5)).toStrictEqual([
          { kind: "archive", key: null, data: { archived: true } },
          { kind: "archive", key: null, data: { archived: false } },
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
        ]);
      }).pipe(Effect.scoped),
  );
});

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
          yield* dataDir,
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
          () =>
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
          yield* dataDir,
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
          () =>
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
    "fails the delete, which names the plugin and keeps the session; the next delete runs the handlers again and deletes it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const runs = { count: 0 };
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const failed = yield* Effect.flip(
              Effect.andThen(
                Actions.call(remove, { session: S1 }),
                Effect.die("the first delete answered"),
              ),
            );
            const kept = kinds(yield* readAll(S1));
            return {
              failed: failed.reason.message,
              kept,
              again: yield* Actions.call(remove, { session: S1 }),
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
            };
          }),
          () =>
            Hooks.on(
              LoopApi.hooks.deleted,
              (value) =>
                Effect.suspend(() => {
                  runs.count += 1;
                  return runs.count === 1 ? Effect.fail("disk full") : Effect.succeed(value);
                }),
              { stage: "extend" },
            ),
        );
        expect(seen).toStrictEqual({
          failed: `pico/loop kept session ${S1}: the hook pico/loop/deleted failed, because the handler of test/ui failed; the details are in pico's log. Delete it again to retry, or turn test/ui off in pico.toml to delete the session without that plugin's cleanup.`,
          kept: ["model", "archive", "archive"],
          again: { _tag: "Deleted" },
          session: null,
        });
        expect(runs.count).toBe(2);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "leaves the session taking no send or archive, also after a restart, until a delete of it succeeds",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const runs = { count: 0 };
        const failOnce = () =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (value) =>
              Effect.suspend(() => {
                runs.count += 1;
                return runs.count === 1 ? Effect.fail("disk full") : Effect.succeed(value);
              }),
            { stage: "extend" },
          );
        const before = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* Effect.exit(Actions.call(remove, { session: S1 }));
            return {
              sent: yield* Actions.call(send, { session: S1, id: I1, text: "hi" }),
              unarchived: yield* Actions.call(archive, { session: S1, archived: false }),
            };
          }),
          failOnce,
        );
        const models = yield* scriptedModels;
        const after = yield* asUi(
          dir,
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
          failOnce,
        );
        expect(before).toStrictEqual({
          sent: { _tag: "NoSession" },
          unarchived: { _tag: "NoSession" },
        });
        expect(after).toStrictEqual({
          sent: { _tag: "NoSession" },
          kept: ["model", "archive", "archive"],
          deleted: { _tag: "Deleted" },
          session: null,
        });
        expect(models.seen).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});

const decodeArchive = Schema.decodeUnknownOption(Archive);

// pico/transcript, except that a write of a deleting mark answers only after release, once the
// transcript has committed it.
const holdingDeletingMark = (
  reached: Deferred.Deferred<void>,
  release: Deferred.Deferred<void>,
) => ({
  ...transcript,
  setup: (settings: Parameters<typeof transcript.setup>[0]) =>
    Effect.map(transcript.setup(settings), (handlers) => ({
      ...handlers,
      write: {
        run: (...[write, call]: Parameters<typeof handlers.write.run>) =>
          Effect.tap(handlers.write.run(write, call), () =>
            write.entries.some(
              ({ data }) => Option.getOrUndefined(decodeArchive(data))?.deleting === true,
            )
              ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release))
              : Effect.void,
          ),
      },
    })),
});

describe("a delete whose caller stops waiting just after the deleting mark is written", () => {
  it.effect("still runs the deleted hook", () =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const ran = yield* Deferred.make<void>();
      const seen = yield* asUi(
        yield* dataDir,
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
        () =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (value) => Effect.as(Deferred.succeed(ran, undefined), value),
            { stage: "extend" },
          ),
        { transcript: holdingDeletingMark(reached, release) },
      );
      expect(seen).toBe("ran");
    }).pipe(Effect.scoped),
  );
});
