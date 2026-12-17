import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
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
  reply,
  replyWith,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  shown,
  text,
  thenInputRead,
  until,
  untilSleeping,
  user,
  watchedTranscript,
} from "../test/loop.ts";

const { create, interrupt, notify, send } = LoopApi.actions;
const awaitInput = LoopApi.actions["await-input"];
type Awaited = typeof awaitInput.output.Type;
const toolCall = LoopApi.hooks["tool-call"];

const started = Effect.gen(function* () {
  yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
});

const waitCall = {
  type: "call",
  id: ToolCallId.make("call_1"),
  name: ToolName.make("wait"),
  input: {},
} as const;

interface Waited {
  readonly answer: Awaited | { readonly failed: string };
  readonly millis: number;
}

// A tool-call handler that answers every call by calling await-input for the call's session, and
// records what await-input answered, or the code it failed with, and how much clock time it took.
const waiting = (timeout: number, waited: Deferred.Deferred<Waited>) => () =>
  Hooks.on(
    toolCall,
    (value) =>
      Effect.gen(function* () {
        const from = yield* Clock.currentTimeMillis;
        const outcome = yield* Effect.result(
          Actions.call(awaitInput, { session: value.session, timeout }),
        );
        const answer =
          outcome._tag === "Success" ? outcome.success : { failed: outcome.failure.reason._tag };
        const millis = (yield* Clock.currentTimeMillis) - from;
        yield* Deferred.succeed(waited, { answer, millis });
        const said = "_tag" in answer ? answer._tag : answer.failed;
        return { ...value, result: { failed: false, text: said } };
      }),
    { stage: "extend", timeout: Duration.hours(1) },
  );

const result = (said: string) => ({
  role: "result",
  call: "call_1",
  failed: false,
  parts: [{ type: "text", text: said }],
});

const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const from = yield* Clock.currentTimeMillis;
    const answer = yield* effect;
    return { answer, millis: (yield* Clock.currentTimeMillis) - from };
  });

const assistantCalls = { role: "assistant", model: fable, parts: [waitCall] };

describe("await-input", () => {
  it.effect(
    "called during a run with nothing unread, waits until a notice arrives and answers Arrived with its seq at once",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const watched = yield* watchedTranscript();
        const waited = yield* Deferred.make<Waited>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* thenInputRead(watched, answer(models, replyWith([waitCall])));
            yield* untilSleeping(60_000);
            yield* TestClock.adjust(Duration.seconds(1));
            const early = yield* Deferred.isDone(waited);
            const sent = yield* acme.as(
              Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }),
            );
            const got = yield* Deferred.await(waited);
            const next = yield* answer(models, text("好的"));
            yield* until(S1, runEnds(1));
            return { early, sent, got, next: next.input };
          }),
          waiting(60, waited),
          { acme: acme.plugin, transcript: watched.definition },
        );
        expect(seen.early).toBe(false);
        expect(seen.sent._tag).toBe("Sent");
        expect(seen.got).toStrictEqual({
          answer: { _tag: "Arrived", seq: seen.sent._tag === "Sent" ? seen.sent.seq : -1 },
          millis: 1000,
        });
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          assistantCalls,
          result("Arrived"),
          user("[from acme/notifier]\njob j1 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Arrived at once with the oldest input sent while the model wrote the reply that called it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const waited = yield* Deferred.make<Waited>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            const first = yield* nextRequest(models);
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "job j1 done" });
            yield* Actions.call(send, { session: S1, id: I3, text: "job j2 done" });
            yield* reply(first, replyWith([waitCall]));
            const got = yield* Deferred.await(waited);
            const next = yield* answer(models, text("好的"));
            yield* until(S1, runEnds(1));
            return { sent, got, next: next.input };
          }),
          waiting(60, waited),
        );
        expect(seen.got).toStrictEqual({
          answer: { _tag: "Arrived", seq: seen.sent._tag === "Sent" ? seen.sent.seq : -1 },
          millis: 0,
        });
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          assistantCalls,
          result("Arrived"),
          user("job j1 done"),
          user("job j2 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not count the input the model already read or an input to another session, and answers TimedOut once its own timeout passes, past the kernel's default of 5 seconds",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const waited = yield* Deferred.make<Waited>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            yield* answer(models, replyWith([waitCall]));
            yield* untilSleeping(8000);
            yield* TestClock.adjust(Duration.seconds(1));
            yield* Actions.call(send, { session: S2, id: I2, text: "别的会话" });
            yield* nextRequest(models);
            yield* TestClock.adjust(Duration.seconds(5));
            const at6 = yield* Deferred.isDone(waited);
            yield* TestClock.adjust(Duration.seconds(2));
            const got = yield* Deferred.await(waited);
            yield* answer(models, text("好的"));
            yield* until(S1, runEnds(1));
            return { at6, got };
          }),
          waiting(8, waited),
        );
        expect(seen).toStrictEqual({
          at6: false,
          got: { answer: { _tag: "TimedOut" }, millis: 8000 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends with the run when the run is interrupted while it waits, and the run ends Interrupted without the clock moving",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const ended = yield* Deferred.make<string>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([waitCall]));
            yield* untilSleeping(60_000);
            const from = yield* Clock.currentTimeMillis;
            const interrupted = yield* Actions.call(interrupt, { session: S1 });
            const call = yield* Deferred.await(ended);
            const millis = (yield* Clock.currentTimeMillis) - from;
            return { interrupted: interrupted._tag, call, millis, entries: yield* readAll(S1) };
          }),
          () =>
            Hooks.on(
              toolCall,
              (value) =>
                Actions.call(awaitInput, { session: value.session, timeout: 60 }).pipe(
                  Effect.onExit((exit) =>
                    Deferred.succeed(
                      ended,
                      exit._tag === "Success" ? exit.value._tag : "interrupted",
                    ),
                  ),
                  Effect.as(value),
                ),
              { stage: "extend", timeout: Duration.hours(1) },
            ),
        );
        expect(seen.interrupted).toBe("Interrupted");
        expect(seen.call).toBe("interrupted");
        expect(seen.millis).toBe(0);
        expect(shown(seen.entries).at(-1)).toStrictEqual({
          kind: "run-end",
          key: null,
          data: { _tag: "Interrupted" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers at once: NoSession for a session that does not exist, and Arrived for an input sent before the session's first model reply",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            const from = yield* Clock.currentTimeMillis;
            const missing = yield* Actions.call(awaitInput, { session: S9, timeout: 60 });
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* nextRequest(models);
            const unread = yield* Actions.call(awaitInput, { session: S1, timeout: 60 });
            const millis = (yield* Clock.currentTimeMillis) - from;
            return { missing, sent, unread, millis };
          }),
        );
        expect(seen.sent._tag).toBe("Sent");
        expect(seen).toStrictEqual({
          missing: { _tag: "NoSession" },
          sent: seen.sent,
          unread: { _tag: "Arrived", seq: seen.sent._tag === "Sent" ? seen.sent.seq : -1 },
          millis: 0,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Arrived with an input the transcript wrote whose send was interrupted before it answered",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            const waiter = yield* thenInputRead(
              held,
              Effect.forkChild(timed(Actions.call(awaitInput, { session: S1, timeout: 60 }))),
            );
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "job j1 done" }),
            );
            const [written] = yield* Deferred.await(held.committed);
            yield* Fiber.interrupt(sending);
            const got = yield* Fiber.join(waiter);
            yield* answer(models, text("好的"));
            yield* until(S1, runEnds(2));
            return { written, got };
          }),
          undefined,
          { transcript: held.definition },
        );
        expect(seen.got).toStrictEqual({
          answer: { _tag: "Arrived", seq: seen.written },
          millis: 0,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Arrived with the older of two inputs when the newer one's send answers first",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            const waiter = yield* thenInputRead(
              held,
              Effect.forkChild(timed(Actions.call(awaitInput, { session: S1, timeout: 60 }))),
            );
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "job j1 done" }),
            );
            const [older] = yield* Deferred.await(held.committed);
            const newer = yield* Actions.call(send, { session: S1, id: I3, text: "job j2 done" });
            const got = yield* Fiber.join(waiter);
            yield* Deferred.succeed(held.release, undefined);
            const sent = yield* Fiber.join(sending);
            const next = yield* answer(models, text("好的"));
            yield* until(S1, runEnds(2));
            return { older, newer, sent, got, next: next.input };
          }),
          undefined,
          { transcript: held.definition },
        );
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: seen.older });
        expect(seen.newer._tag === "Sent" && seen.newer.seq > (seen.older ?? 0)).toBe(true);
        expect(seen.got).toStrictEqual({ answer: { _tag: "Arrived", seq: seen.older }, millis: 0 });
        expect(seen.next.messages.slice(-2)).toStrictEqual([
          user("job j1 done"),
          user("job j2 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession at once when its session is deleted while it waits", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const watched = yield* watchedTranscript();
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("先看一下电源"));
          yield* until(S1, runEnds(1));
          const waiter = yield* thenInputRead(
            watched,
            Effect.forkChild(timed(Actions.call(awaitInput, { session: S1, timeout: 60 }))),
          );
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          return { deleted, got: yield* Fiber.join(waiter) };
        }),
        undefined,
        { transcript: watched.definition },
      );
      expect(seen).toStrictEqual({
        deleted: { _tag: "Deleted" },
        got: { answer: { _tag: "NoSession" }, millis: 0 },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Arrived with an input that comes in while it waits, even when the model reads that input before the wake reaches it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([waitCall]));
            const second = yield* nextRequest(models);
            const waiter = yield* thenInputRead(
              held,
              Effect.forkChild(timed(Actions.call(awaitInput, { session: S1, timeout: 60 }))),
            );
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "job j1 done" }),
            );
            const [written] = yield* Deferred.await(held.committed);
            yield* reply(second, text("先看一下电源"));
            const third = yield* answer(models, text("好的"));
            yield* until(S1, runEnds(2));
            yield* Deferred.succeed(held.release, undefined);
            yield* Fiber.join(sending);
            return { written, read: third.input.messages.at(-1), got: yield* Fiber.join(waiter) };
          }),
          undefined,
          { transcript: held.definition },
        );
        expect(seen).toStrictEqual({
          written: seen.written,
          read: user("job j1 done"),
          got: { answer: { _tag: "Arrived", seq: seen.written }, millis: 0 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession as soon as its session is deleted, before the delete has stopped the session's run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const watched = yield* watchedTranscript();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            const first = yield* nextRequest(models);
            models.stubborn.add(S1);
            yield* reply(first, replyWith([waitCall]));
            const second = yield* nextRequest(models);
            const waiter = yield* thenInputRead(
              watched,
              Effect.forkChild(timed(Actions.call(awaitInput, { session: S1, timeout: 60 }))),
            );
            const archiving = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.archive, { session: S1, archived: true }),
            );
            yield* until(S1, (entries) => entries.some(({ kind }) => kind === "archive"));
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: S1 }),
            );
            const got = yield* Fiber.join(waiter);
            const deletingWhenAnswered = deleting.pollUnsafe() === undefined;
            yield* reply(second, text("先看一下电源"));
            yield* Fiber.join(archiving);
            return { got, deletingWhenAnswered, deleted: yield* Fiber.join(deleting) };
          }),
          undefined,
          { transcript: watched.definition },
        );
        expect(seen).toStrictEqual({
          got: { answer: { _tag: "NoSession" }, millis: 0 },
          deletingWhenAnswered: true,
          deleted: { _tag: "Deleted" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers TimedOut once its timeout passes when its first look at the transcript takes that long",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const reads = { slow: false };
        const slowed: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              read: {
                run: (read, call) =>
                  reads.slow
                    ? Effect.andThen(
                        Effect.sleep(Duration.seconds(4)),
                        handlers.read.run(read, call),
                      )
                    : handlers.read.run(read, call),
              },
            })),
        };
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            reads.slow = true;
            const waiter = yield* Effect.forkChild(
              timed(
                Effect.map(
                  Effect.result(Actions.call(awaitInput, { session: S1, timeout: 8 })),
                  (outcome) =>
                    outcome._tag === "Success"
                      ? outcome.success
                      : { failed: outcome.failure.reason._tag },
                ),
              ),
            );
            yield* untilSleeping(4000);
            yield* TestClock.adjust(Duration.seconds(4));
            yield* untilSleeping(4000);
            yield* TestClock.adjust(Duration.seconds(4));
            yield* TestClock.adjust(Duration.seconds(10));
            return yield* Fiber.join(waiter);
          }),
          undefined,
          { transcript: slowed },
        );
        expect(seen).toStrictEqual({ answer: { _tag: "TimedOut" }, millis: 8000 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Arrived with an input that comes in after it was called and that the model reads before its first look reads what the model has read",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const gate = {
          armed: false,
          reached: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };
        const gated: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              read: {
                run: (read, call) =>
                  Effect.suspend(() => {
                    const held =
                      gate.armed &&
                      read.after === undefined &&
                      read.where?.values.includes("model-result") === true;
                    if (held) gate.armed = false;
                    return held
                      ? Deferred.succeed(gate.reached, undefined).pipe(
                          Effect.andThen(Deferred.await(gate.release)),
                          Effect.andThen(handlers.read.run(read, call)),
                        )
                      : handlers.read.run(read, call);
                  }),
              },
            })),
        };
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            gate.armed = true;
            const waiter = yield* Effect.forkChild(
              timed(Actions.call(awaitInput, { session: S1, timeout: 60 })),
            );
            yield* Deferred.await(gate.reached);
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "job j1 done" });
            const read = yield* answer(models, text("好的"));
            yield* until(S1, runEnds(2));
            yield* Deferred.succeed(gate.release, undefined);
            return { sent, read: read.input.messages.at(-1), got: yield* Fiber.join(waiter) };
          }),
          undefined,
          { transcript: gated },
        );
        expect(seen).toStrictEqual({
          sent: seen.sent,
          read: user("job j1 done"),
          got: {
            answer: { _tag: "Arrived", seq: seen.sent._tag === "Sent" ? seen.sent.seq : -1 },
            millis: 0,
          },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a timeout that is not a whole number of seconds from 1 to 3600", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          const refused = (timeout: number) =>
            Effect.map(
              Effect.result(Actions.call(awaitInput, { session: S1, timeout })),
              (outcome) => (outcome._tag === "Failure" ? outcome.failure.reason._tag : "answered"),
            );
          return [yield* refused(0), yield* refused(3601), yield* refused(1.5)];
        }),
      );
      expect(seen).toStrictEqual(["Invalid", "Invalid", "Invalid"]);
    }).pipe(Effect.scoped),
  );
});
