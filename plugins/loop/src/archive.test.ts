import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { type Entry, TranscriptApi } from "@usepico/transcript/api";
import {
  acmeNotifier,
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  readAll,
  replyWith,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  settle,
  shown,
  text,
  until,
  user,
} from "../test/loop.ts";

const { archive, create, interrupt, notify, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const lpstat = {
  type: "call",
  id: ToolCallId.make("call_1"),
  name: ToolName.make("lpstat"),
  input: {},
} as const;

const notice = (said: string) => user(`[from acme/notifier]\n${said}`);

const archivedCalls = (calls: Array<typeof LoopApi.hooks.archived.value.Type>) => () =>
  Hooks.on(
    LoopApi.hooks.archived,
    (value) =>
      Effect.sync(() => {
        calls.push(value);
        return value;
      }),
    { stage: "extend" },
  );

describe("a notice after an interrupt", () => {
  it.effect(
    "is written without a run-start and answers Held; the next send starts one run that reads the notice, then the message",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* nextRequest(models);
            yield* Actions.call(interrupt, { session: S1 });
            const held = yield* acme.as(
              Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }),
            );
            yield* settle;
            const heldEntries = kinds(yield* readAll(S1));
            const requestsWhileHeld = models.seen.length;
            const sent = yield* Actions.call(send, { session: S1, id: I3, text: "接着查" });
            const next = yield* answer(models, text("好的"));
            const entries = yield* until(S1, runEnds(2));
            return { held, heldEntries, requestsWhileHeld, sent, next: next.input, entries };
          }),
          undefined,
          { acme: acme.plugin },
        );
        expect(seen.held).toStrictEqual({ _tag: "Held", seq: seen.entries[4]?.seq });
        expect(seen.heldEntries).toStrictEqual(["model", "input", "run-start", "run-end", "input"]);
        expect(seen.requestsWhileHeld).toBe(1);
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: seen.entries[5]?.seq });
        expect(kinds(seen.entries).slice(5)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          notice("job j1 done"),
          user("接着查"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers Held after pico restarts, because the hold is read from the transcript", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const before = yield* scriptedModels;
      yield* asUi(
        dir,
        before,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* nextRequest(before);
          yield* Actions.call(interrupt, { session: S1 });
        }),
      );
      const after = yield* scriptedModels;
      const acme = yield* acmeNotifier;
      const seen = yield* asUi(
        dir,
        after,
        Effect.gen(function* () {
          const held = yield* acme.as(
            Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }),
          );
          yield* settle;
          return { held: held._tag, entries: kinds(yield* readAll(S1)) };
        }),
        undefined,
        { acme: acme.plugin },
      );
      expect(seen).toStrictEqual({
        held: "Held",
        entries: ["model", "input", "run-start", "run-end", "input"],
      });
      expect(after.seen).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});

describe("archive", () => {
  it.effect(
    "ends the open run as Interrupted and writes archived true in one write, ends the model request, runs the archived hook, and answers Archived; again it answers Unchanged and writes nothing, and a notice is held",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const calls: Array<typeof LoopApi.hooks.archived.value.Type> = [];
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const request = yield* nextRequest(models);
            const archived = yield* Actions.call(archive, { session: S1, archived: true });
            yield* Deferred.await(request.interrupted);
            const hookCalls = calls.length;
            const again = yield* Actions.call(archive, { session: S1, archived: true });
            const stopped = yield* Actions.call(interrupt, { session: S1 });
            const held = yield* acme.as(
              Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }),
            );
            yield* settle;
            return { archived, hookCalls, again, stopped, held, entries: yield* readAll(S1) };
          }),
          archivedCalls(calls),
          { acme: acme.plugin },
        );
        expect(shown(seen.entries).slice(3)).toStrictEqual([
          { kind: "run-end", key: null, data: { _tag: "Interrupted" } },
          { kind: "archive", key: null, data: { archived: true } },
          {
            kind: "input",
            key: I2,
            data: { from: "acme/notifier", text: "job j1 done", notice: true },
          },
        ]);
        expect(seen.entries[4]?.seq).toBe((seen.entries[3]?.seq ?? 0) + 1);
        expect(seen.archived).toStrictEqual({ _tag: "Archived", seq: seen.entries[4]?.seq });
        expect(seen.hookCalls).toBe(1);
        expect(calls).toStrictEqual([{ session: S1, archived: true }]);
        expect(seen.again).toStrictEqual({ _tag: "Unchanged" });
        expect(seen.stopped).toStrictEqual({ _tag: "Idle" });
        expect(seen.held).toStrictEqual({ _tag: "Held", seq: seen.entries[5]?.seq });
        expect(models.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a send to an archived session writes archived false, the input and a run-start at consecutive seqs, runs the hook with false, and starts a run that reads the held notice",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const calls: Array<typeof LoopApi.hooks.archived.value.Type> = [];
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* acme.as(Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }));
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "回来了" });
            const request = yield* answer(models, text("好的"));
            return { sent, request: request.input, entries: yield* until(S1, runEnds(1)) };
          }),
          archivedCalls(calls),
          { acme: acme.plugin },
        );
        const [unarchived, input, start] = seen.entries.slice(3);
        expect(shown([unarchived, input, start] as ReadonlyArray<Entry>)).toStrictEqual([
          { kind: "archive", key: null, data: { archived: false } },
          { kind: "input", key: I2, data: { from: "test/ui", text: "回来了" } },
          { kind: "run-start", key: null, data: {} },
        ]);
        expect([input?.seq, start?.seq]).toStrictEqual([
          (unarchived?.seq ?? 0) + 1,
          (unarchived?.seq ?? 0) + 2,
        ]);
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: input?.seq });
        expect(calls).toStrictEqual([
          { session: S1, archived: true },
          { session: S1, archived: false },
        ]);
        expect(seen.request.messages).toStrictEqual([notice("job j1 done"), user("回来了")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "archived false on an archived session writes archived false, runs the hook and starts no run; a notice then starts one",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const calls: Array<typeof LoopApi.hooks.archived.value.Type> = [];
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const unarchived = yield* Actions.call(archive, { session: S1, archived: false });
            yield* settle;
            const afterUnarchive = kinds(yield* readAll(S1));
            const requests = models.seen.length;
            const sent = yield* acme.as(
              Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }),
            );
            yield* answer(models, text("好的"));
            return {
              unarchived,
              afterUnarchive,
              requests,
              sent: sent._tag,
              entries: yield* until(S1, runEnds(1)),
            };
          }),
          archivedCalls(calls),
          { acme: acme.plugin },
        );
        expect(seen.unarchived).toStrictEqual({ _tag: "Archived", seq: seen.entries[2]?.seq });
        expect(seen.afterUnarchive).toStrictEqual(["model", "archive", "archive"]);
        expect(seen.requests).toBe(0);
        expect(seen.sent).toBe("Sent");
        expect(kinds(seen.entries).slice(3)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(calls).toStrictEqual([
          { session: S1, archived: true },
          { session: S1, archived: false },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Unchanged for archived false on a session that is not archived, and NoSession for a session that does not exist",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const calls: Array<typeof LoopApi.hooks.archived.value.Type> = [];
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            return {
              unchanged: yield* Actions.call(archive, { session: S1, archived: false }),
              missing: yield* Actions.call(archive, { session: S9, archived: true }),
              missingFalse: yield* Actions.call(archive, { session: S9, archived: false }),
              entries: kinds(yield* readAll(S1)),
            };
          }),
          archivedCalls(calls),
        );
        expect(seen).toStrictEqual({
          unchanged: { _tag: "Unchanged" },
          missing: { _tag: "NoSession" },
          missingFalse: { _tag: "NoSession" },
          entries: ["model"],
        });
        expect(calls).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("an archive entry written while a run waits on a tool call", () => {
  it.effect("leaves the run going to its end, and turns into no message", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* answer(models, replyWith([lpstat]));
          const second = yield* answer(models, text("好了"));
          return { second: second.input.messages, entries: yield* until(S1, runEnds(1)) };
        }),
        () =>
          Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              Effect.as(
                Actions.call(TranscriptApi.actions.write, {
                  session: value.session,
                  entries: [{ kind: "archive", data: { archived: false } }],
                }),
                { ...value, result: { failed: false, text: "ok" } },
              ),
            { stage: "extend" },
          ),
      );
      expect(kinds(seen.entries).slice(3)).toStrictEqual([
        "model-result",
        "archive",
        "tool-result",
        "model-result",
        "run-end",
      ]);
      expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      expect(seen.second).toHaveLength(3);
    }).pipe(Effect.scoped),
  );
});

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
      expect(read).toStrictEqual([["model", "archive"]]);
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
          during: ["model", "archive"],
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

describe("archive with unchangedSince", () => {
  it.effect(
    "answers Unchanged and writes nothing when the session's archive state changed after that seq",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const first = yield* Actions.call(archive, { session: S1, archived: true });
            const second = yield* Actions.call(archive, { session: S1, archived: false });
            if (first._tag !== "Archived" || second._tag !== "Archived")
              return yield* Effect.die("no archive entry");
            const stale = yield* Actions.call(archive, {
              session: S1,
              archived: true,
              unchangedSince: first.seq,
            });
            const before = kinds(yield* readAll(S1));
            const fresh = yield* Actions.call(archive, {
              session: S1,
              archived: true,
              unchangedSince: second.seq,
            });
            return { stale, before, fresh: fresh._tag, after: kinds(yield* readAll(S1)) };
          }),
        );
        expect(seen).toStrictEqual({
          stale: { _tag: "Unchanged" },
          before: ["model", "archive", "archive"],
          fresh: "Archived",
          after: ["model", "archive", "archive", "archive"],
        });
      }).pipe(Effect.scoped),
  );
});

describe("the loop starting", () => {
  it.effect(
    "runs the archived hook with archived true for each archived session, and for no other session",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            yield* Actions.call(create, { id: S9, cwd: "/tmp/w", model: fable });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "archive", data: { archived: true } }],
            });
            yield* Actions.call(archive, { session: S2, archived: true });
            yield* Actions.call(archive, { session: S2, archived: false });
          }),
        );
        const calls: Array<typeof LoopApi.hooks.archived.value.Type> = [];
        const ran = yield* Deferred.make<void>();
        yield* asUi(dir, yield* scriptedModels, Effect.andThen(Deferred.await(ran), settle), () =>
          Hooks.on(
            LoopApi.hooks.archived,
            (value) =>
              Effect.sync(() => {
                calls.push(value);
                return value;
              }).pipe(Effect.tap(Deferred.succeed(ran, undefined))),
            { stage: "extend" },
          ),
        );
        expect(calls).toStrictEqual([{ session: S1, archived: true }]);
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
          kept: ["model", "archive"],
          again: { _tag: "Deleted" },
          session: null,
        });
        expect(runs.count).toBe(2);
      }).pipe(Effect.scoped),
  );
});
