import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { ActionName, Actions, Decision, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  onActionCall,
  readAll,
  type ReplyOutput,
  replyWith,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  settle,
  shown,
  tempDir,
  text,
  transient,
  until,
  untilSleeping,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;
const started = Effect.gen(function* () {
  yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
});

describe("a restart on the same data dir", () => {
  it.effect("writes resume for a run left open and finishes it without any call", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      yield* asUi(models1, Effect.andThen(started, nextRequest(models1)), { dir });
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const request = yield* answer(models, text("先看一下电源"));
          return { request: request.input, entries: yield* until(S1, runEnds(1)) };
        }),
        { dir },
      );
      expect(shown(seen.entries).slice(2)).toStrictEqual([
        { kind: "run-start", key: null, data: {} },
        { kind: "resume", key: null, data: {} },
        {
          kind: "model-result",
          key: null,
          data: { ...text("先看一下电源"), seen: seen.entries[3]?.seq },
        },
        { kind: "run-end", key: null, data: { _tag: "Done" } },
      ]);
      expect(seen.request.messages).toStrictEqual([user("打印机打印不了")]);
    }).pipe(Effect.scoped),
  );

  it.effect("counts the resume as a stall, so four errors and a restart end the run Failed", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      yield* asUi(
        models1,
        Effect.gen(function* () {
          yield* started;
          for (const _ of [1, 2, 3, 4]) yield* answer(models1, transient(0));
          return yield* nextRequest(models1);
        }),
        { dir },
      );
      const models = yield* scriptedModels;
      const ended = yield* asUi(
        models,
        Effect.raceFirst(
          Effect.map(until(S1, runEnds(1)), (entries) => shown(entries).slice(-2)),
          Effect.as(Queue.take(models.requests), "the model was called again"),
        ),
        { dir },
      );
      expect(ended).toStrictEqual([
        { kind: "resume", key: null, data: {} },
        {
          kind: "run-end",
          key: null,
          data: { _tag: "Failed", error: "no progress after 5 attempts" },
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a Transient error retried across restarts ends the run Failed at the stall cap, one request per kernel",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const kernels: Array<{ readonly requests: number; readonly outcome: string }> = [];
        while (kernels.length < 6 && kernels.at(-1)?.outcome !== "ended") {
          const models = yield* scriptedModels;
          const first = kernels.length === 0;
          kernels.push(
            yield* asUi(
              models,
              Effect.gen(function* () {
                if (first) yield* started;
                yield* answer(models, transient(2000));
                const outcome = yield* Effect.raceFirst(
                  Effect.as(until(S1, runEnds(1)), "ended"),
                  Effect.as(untilSleeping(2000), "waiting"),
                );
                return { requests: models.seen.length, outcome };
              }),
              { dir },
            ),
          );
        }
        expect(kernels).toStrictEqual([
          { requests: 1, outcome: "waiting" },
          { requests: 1, outcome: "waiting" },
          { requests: 1, outcome: "ended" },
        ]);
        const models = yield* scriptedModels;
        const entries = yield* asUi(models, until(S1, runEnds(1)), { dir });
        const error = transient(2000);
        expect(shown(entries).slice(3)).toStrictEqual([
          { kind: "model-result", key: null, data: { ...error, seen: entries[2]?.seq } },
          { kind: "resume", key: null, data: {} },
          { kind: "model-result", key: null, data: { ...error, seen: entries[4]?.seq } },
          { kind: "resume", key: null, data: {} },
          { kind: "model-result", key: null, data: { ...error, seen: entries[6]?.seq } },
          {
            kind: "run-end",
            key: null,
            data: { _tag: "Failed", error: "no progress after 5 attempts" },
          },
        ]);
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("resumes every other session when one session's open run cannot be read", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      yield* asUi(
        models1,
        Effect.gen(function* () {
          for (const [id, input] of [
            [S1, I1],
            [S2, I2],
          ] as const) {
            yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: id, id: input, text: `hello ${id}` });
          }
          yield* nextRequest(models1);
          yield* nextRequest(models1);
        }),
        { dir },
      );
      const isS1 = Schema.is(Schema.Struct({ session: Schema.Literal(S1) }));
      const denyLoopReadingS1 = () =>
        onActionCall((value) =>
          Effect.succeed(
            value.call.action === TranscriptApi.actions.read.name &&
              value.call.by === LoopApi.name &&
              value.decision._tag === "Continue" &&
              isS1(value.decision.input)
              ? { call: value.call, decision: Decision.block("S1 is unreadable") }
              : value,
          ),
        );
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const request = yield* answer(models, text("S2 done"));
          return { request: request.input, entries: yield* until(S2, runEnds(1)) };
        }),
        { dir, more: denyLoopReadingS1 },
      );
      expect(seen.request.cacheKey).toBe(S2);
      expect(shown(seen.entries).slice(3)).toStrictEqual([
        { kind: "resume", key: null, data: {} },
        {
          kind: "model-result",
          key: null,
          data: { ...text("S2 done"), seen: seen.entries[3]?.seq },
        },
        { kind: "run-end", key: null, data: { _tag: "Done" } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("resumes only the sessions whose run is still open", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      const s1AtStop = yield* asUi(
        models1,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* answer(models1, text("先看一下电源"));
          yield* until(S1, runEnds(1));
          yield* Actions.call(send, { session: S2, id: I2, text: "算了，查下墨盒" });
          yield* nextRequest(models1);
          return yield* readAll(S1);
        }),
        { dir },
      );
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Effect.forkChild(Effect.forever(answer(models, text("墨盒还有一半"))));
          const s2 = yield* until(S2, runEnds(1));
          const sentAfterRecovery = yield* Actions.call(send, {
            session: S9,
            id: I3,
            text: "Hi.",
          });
          yield* settle;
          return {
            sentAfterRecovery: sentAfterRecovery._tag,
            s1: yield* readAll(S1),
            s2,
            requests: models.seen.map(({ cacheKey }) => cacheKey),
            inFlight: [...models.inFlight],
          };
        }),
        { dir },
      );
      expect(seen.sentAfterRecovery).toBe("NoSession");
      expect(seen.s1).toStrictEqual(s1AtStop);
      expect(shown(seen.s1)).toStrictEqual([
        { kind: "model", key: "model", data: { model: fable } },
        { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
        { kind: "run-start", key: null, data: {} },
        {
          kind: "model-result",
          key: null,
          data: { ...text("先看一下电源"), seen: seen.s1[2]?.seq },
        },
        { kind: "run-end", key: null, data: { _tag: "Done" } },
      ]);
      expect(seen.requests).toStrictEqual([S2]);
      expect(seen.inFlight).toStrictEqual([]);
      expect(shown(seen.s2).slice(-4)).toStrictEqual([
        { kind: "run-start", key: null, data: {} },
        { kind: "resume", key: null, data: {} },
        {
          kind: "model-result",
          key: null,
          data: { ...text("墨盒还有一半"), seen: seen.s2.at(-3)?.seq },
        },
        { kind: "run-end", key: null, data: { _tag: "Done" } },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("a send that fails picks up the session's open run that no fiber drives", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models1 = yield* scriptedModels;
      yield* asUi(
        models1,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          yield* nextRequest(models1);
        }),
        { dir },
      );
      let denied = 0;
      const isS1 = Schema.is(Schema.Struct({ session: Schema.Literal(S1) }));
      const denyLoopReadingS1Twice = () =>
        onActionCall((value) =>
          Effect.sync(() => {
            if (
              denied === 2 ||
              value.call.action !== TranscriptApi.actions.read.name ||
              value.call.by !== LoopApi.name ||
              value.decision._tag !== "Continue" ||
              !isS1(value.decision.input)
            )
              return value;
            denied += 1;
            return { call: value.call, decision: Decision.block("S1 is unreadable") };
          }),
        );
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* settle;
          const sent = yield* Effect.exit(
            Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" }),
          );
          const request = yield* answer(models, text("先看一下电源"));
          return {
            sent: sent._tag,
            messages: request.input.messages,
            entries: yield* until(S1, runEnds(1)),
          };
        }),
        { dir, more: denyLoopReadingS1Twice },
      );
      expect(seen.sent).toBe("Failure");
      expect(seen.messages).toStrictEqual([user("打印机打印不了")]);
      expect(seen.entries.map(({ kind }) => kind)).toStrictEqual([
        "model",
        "input",
        "run-start",
        "model-result",
        "run-end",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a send waiting until the loop has looked at every session for a run to resume",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, text("先看一下电源"));
            yield* until(S1, runEnds(1));
          }),
          { dir },
        );
        const gate = yield* Deferred.make<void>();
        let held = false;
        const isS1 = Schema.is(Schema.Struct({ session: Schema.Literal(S1) }));
        const holdRecoveryRead = () =>
          onActionCall((value) => {
            if (
              held ||
              value.call.action !== TranscriptApi.actions.read.name ||
              value.call.by !== LoopApi.name ||
              value.call.chain.length > 0 ||
              value.decision._tag !== "Continue" ||
              !isS1(value.decision.input)
            )
              return Effect.succeed(value);
            held = true;
            return Effect.as(Deferred.await(gate), value);
          });
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" }),
            );
            yield* settle;
            const answeredWhileHeld = sending.pollUnsafe() !== undefined;
            yield* Deferred.succeed(gate, undefined);
            const sent = yield* Fiber.join(sending);
            yield* answer(models, text("墨盒还有一半"));
            return {
              held,
              answeredWhileHeld,
              sent: sent._tag,
              entries: shown(yield* until(S1, runEnds(2))).slice(5),
            };
          }),
          { dir, more: holdRecoveryRead },
        );
        expect(seen).toStrictEqual({
          held: true,
          answeredWhileHeld: false,
          sent: "Sent",
          entries: [
            { kind: "input", key: I2, data: { from: "test/ui", text: "算了，查下墨盒" } },
            { kind: "run-start", key: null, data: {} },
            {
              kind: "model-result",
              key: null,
              data: { ...text("墨盒还有一半"), seen: 7 },
            },
            { kind: "run-end", key: null, data: { _tag: "Done" } },
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resumes a run whose tool-results were written before they carried action and output, sends the model each result's text, and stores action and output for a call it answers after the restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const call = (id: string, name: string) =>
          ({
            type: "call",
            id: ToolCallId.make(id),
            name: ToolName.make(name),
            input: {},
          }) as const;
        const asked = replyWith([call("call_1", "lpstat"), call("call_2", "cancel")]);
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const written = yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
                { kind: "run-start", data: {} },
              ],
            });
            const seen = written._tag === "Written" ? written.seqs[0] : undefined;
            if (seen === undefined) return yield* Effect.die("the transcript wrote no input");
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                { kind: "model-result", data: { ...asked, seen } },
                { kind: "tool-result", data: { call: "call_1", failed: false, text: "hp idle" } },
                { kind: "tool-result", data: { call: "call_2", failed: true, text: "no job" } },
              ],
            });
          }),
          { dir },
        );
        const answering = () =>
          Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              Effect.succeed({
                ...value,
                result: {
                  failed: false,
                  text: "hp printing",
                  action: ActionName.make("acme/cups/lpstat"),
                  output: { printing: true },
                },
              }),
            { stage: "extend" },
          );
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const first = yield* answer(models, replyWith([call("call_3", "lpstat")]));
            const second = yield* answer(models, text("打印机好了"));
            const entries = yield* until(S1, runEnds(1));
            return {
              first: first.input.messages,
              second: second.input.messages,
              stored: shown(entries).filter(({ kind }) => kind === "tool-result"),
            };
          }),
          { dir, more: answering },
        );
        const old = [
          user("打印机打印不了"),
          { role: "assistant", model: fable, parts: asked.content },
          {
            role: "result",
            call: "call_1",
            failed: false,
            parts: [{ type: "text", text: "hp idle" }],
          },
          {
            role: "result",
            call: "call_2",
            failed: true,
            parts: [{ type: "text", text: "no job" }],
          },
        ];
        expect(seen.first).toStrictEqual(old);
        expect(seen.second).toStrictEqual([
          ...old,
          { role: "assistant", model: fable, parts: [call("call_3", "lpstat")] },
          {
            role: "result",
            call: "call_3",
            failed: false,
            parts: [{ type: "text", text: "hp printing" }],
          },
        ]);
        expect(seen.stored).toStrictEqual([
          {
            kind: "tool-result",
            key: null,
            data: { call: "call_1", failed: false, text: "hp idle" },
          },
          {
            kind: "tool-result",
            key: null,
            data: { call: "call_2", failed: true, text: "no job" },
          },
          {
            kind: "tool-result",
            key: null,
            data: {
              call: "call_3",
              failed: false,
              text: "hp printing",
              action: "acme/cups/lpstat",
              output: { printing: true },
            },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  describe("a run left with its last model-result written and no run-end", () => {
    const leadsWithRunEnd = Schema.is(
      Schema.Struct({
        entries: Schema.TupleWithRest(
          Schema.Tuple([Schema.Struct({ kind: Schema.Literal("run-end") })]),
          [Schema.Unknown],
        ),
      }),
    );
    const holdRunEnd = () =>
      onActionCall((value) =>
        value.call.action === TranscriptApi.actions.write.name &&
        value.decision._tag === "Continue" &&
        leadsWithRunEnd(value.decision.input)
          ? Effect.as(Effect.never, value)
          : Effect.succeed(value),
      );
    const leftAfter = (results: ReadonlyArray<ReplyOutput>) =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            for (const result of results) yield* answer(models1, result);
            yield* until(
              S1,
              (entries) =>
                entries.filter(({ kind }) => kind === "model-result").length === results.length,
            );
          }),
          { dir, more: holdRunEnd },
        );
        const models = yield* scriptedModels;
        return yield* asUi(
          models,
          Effect.raceFirst(
            Effect.map(until(S1, runEnds(1)), (entries) => shown(entries).slice(-2)),
            Effect.as(Queue.take(models.requests), "the model was called again"),
          ),
          { dir },
        );
      });

    it.effect("ends Done after a Reply without calling the model again", () =>
      Effect.gen(function* () {
        expect(yield* leftAfter([text("先看一下电源")])).toStrictEqual([
          { kind: "resume", key: null, data: {} },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "ends Failed with a Rejected error's message, though the run is past the stall cap",
      () =>
        Effect.gen(function* () {
          const rejected: ReplyOutput = {
            _tag: "Error",
            model: fable,
            error: { _tag: "Rejected", message: "bad request" },
          };
          expect(
            yield* leftAfter([transient(0), transient(0), transient(0), transient(0), rejected]),
          ).toStrictEqual([
            { kind: "resume", key: null, data: {} },
            { kind: "run-end", key: null, data: { _tag: "Failed", error: "bad request" } },
          ]);
        }).pipe(Effect.scoped),
    );
  });
});
