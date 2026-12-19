import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  reply,
  type ReplyInput,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  tempDir,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, interrupt, send } = LoopApi.actions;
const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");

const call = (id: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make("lpstat"), input: {} }) as const;

const assistant = (content: Reply["content"]) => ({
  role: "assistant",
  model: fable,
  parts: content,
});

const result = (id: string, failed: boolean, said: string) => ({
  role: "result",
  call: id,
  failed,
  parts: [{ type: "text", text: said }],
});

const rejected = {
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message: "bad request" },
} as const;

describe("the messages of a session's request", () => {
  it.effect(
    "keep an input sent during a request after the reply and its results, drop a failed model call, and answer the calls a restart and an interrupt left open",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const answeringC1 = (running: Deferred.Deferred<void>) => () =>
          Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              value.call.id === "c1"
                ? Effect.succeed({ ...value, result: { failed: false, text: "hp idle" } })
                : Effect.andThen(Deferred.succeed(running, undefined), Effect.never),
            { stage: "extend" },
          );
        const models1 = yield* scriptedModels;
        const running1 = yield* Deferred.make<void>();
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const first = yield* nextRequest(models1);
            yield* Actions.call(send, { session: S1, id: I2, text: "是 HP 的" });
            yield* reply(first, replyWith([{ type: "text", text: "看看" }, call("c1")]));
            yield* answer(models1, rejected);
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I3, text: "再试试" });
            yield* answer(models1, replyWith([call("c2")]));
            yield* Deferred.await(running1);
          }),
          { dir, more: answeringC1(running1) },
        );
        const models2 = yield* scriptedModels;
        const running2 = yield* Deferred.make<void>();
        const last = yield* asUi(
          models2,
          Effect.gen(function* () {
            yield* answer(models2, replyWith([{ type: "text", text: "好了" }, call("c3")]));
            yield* Deferred.await(running2);
            yield* Actions.call(interrupt, { session: S1 });
            yield* Actions.call(send, { session: S1, id: I4, text: "怎么停了" });
            const request = yield* answer(models2, text("刚才被打断了"));
            yield* until(S1, runEnds(3));
            return request.input;
          }),
          { dir, more: answeringC1(running2) },
        );
        expect(last.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant([{ type: "text", text: "看看" }, call("c1")]),
          result("c1", false, "hp idle"),
          user("是 HP 的"),
          user("再试试"),
          assistant([call("c2")]),
          result("c2", true, "interrupted: pico restarted while this ran"),
          assistant([{ type: "text", text: "好了" }, call("c3")]),
          result("c3", true, "interrupted: the run ended"),
          user("怎么停了"),
        ]);
      }).pipe(Effect.scoped),
  );
});

const ui = PluginName.make("test/ui");
const seq = (at: number) => Seq.make(at);
const input = (at: number, said: string): LoopEntry => ({
  seq: seq(at),
  kind: "input",
  key: I1,
  data: { from: ui, text: said },
});
const runStart = (at: number): LoopEntry => ({ seq: seq(at), kind: "run-start", data: {} });
const replied = (at: number, seen: number, content: Reply["content"]): LoopEntry => ({
  seq: seq(at),
  kind: "model-result",
  data: { ...replyWith(content), seen: seq(seen) },
});
const toolResult = (at: number, id: string, said: string): LoopEntry => ({
  seq: seq(at),
  kind: "tool-result",
  data: { call: ToolCallId.make(id), failed: false, text: said },
});
const resume = (at: number): LoopEntry => ({ seq: seq(at), kind: "resume", data: {} });
const runEnd = (at: number): LoopEntry => ({
  seq: seq(at),
  kind: "run-end",
  data: { _tag: "Interrupted" },
});

// The messages the model gets when a request handler replaces the session's entries with these.
const messagesFor = (entries: ReadonlyArray<LoopEntry>) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const request: ReplyInput = yield* asUi(
      models,
      Effect.gen(function* () {
        yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
        yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
        const sent = yield* answer(models, text("ok"));
        yield* until(S1, runEnds(1));
        return sent.input;
      }),
      {
        more: () =>
          Hooks.on(LoopApi.hooks.request, (value) => Effect.succeed({ ...value, entries }), {
            stage: "extend",
          }),
      },
    );
    return request.messages;
  });

describe("the messages of a request handler's entries", () => {
  it.effect("answer no call for a run-end or resume outside a run", () =>
    Effect.gen(function* () {
      expect(yield* messagesFor([replied(1, 0, [call("c1")]), resume(2), runEnd(3)])).toStrictEqual(
        [assistant([call("c1")])],
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answer the first unanswered call with a tool-result's id, and the rest in reply order when the run ends",
    () =>
      Effect.gen(function* () {
        expect(
          yield* messagesFor([
            runStart(1),
            replied(2, 1, [call("a"), call("b"), call("a")]),
            toolResult(3, "a", "one"),
            runEnd(4),
          ]),
        ).toStrictEqual([
          assistant([call("a"), call("b"), call("a")]),
          result("a", false, "one"),
          result("b", true, "interrupted: the run ended"),
          result("a", true, "interrupted: the run ended"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answer a run's open calls as ended when a run starts with no run-end before it", () =>
    Effect.gen(function* () {
      expect(
        yield* messagesFor([runStart(1), replied(2, 1, [call("c1")]), runStart(3), input(4, "U2")]),
      ).toStrictEqual([
        assistant([call("c1")]),
        result("c1", true, "interrupted: the run ended"),
        user("U2"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "put each result of a reply after it in the order the results came, then answer the calls left",
    () =>
      Effect.gen(function* () {
        expect(
          yield* messagesFor([
            runStart(1),
            replied(2, 1, [call("c1"), call("c2"), call("c3"), call("c4")]),
            toolResult(3, "c3", "three"),
            toolResult(4, "c1", "one"),
            resume(5),
          ]),
        ).toStrictEqual([
          assistant([call("c1"), call("c2"), call("c3"), call("c4")]),
          result("c3", false, "three"),
          result("c1", false, "one"),
          result("c2", true, "interrupted: pico restarted while this ran"),
          result("c4", true, "interrupted: pico restarted while this ran"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("keep inputs after every reply that shares a seen below them", () =>
    Effect.gen(function* () {
      expect(
        yield* messagesFor([
          runStart(1),
          input(2, "U1"),
          input(3, "U2"),
          replied(4, 1, [{ type: "text", text: "r1" }]),
          replied(5, 1, [{ type: "text", text: "r2" }]),
          replied(6, 2, [{ type: "text", text: "r3" }]),
        ]),
      ).toStrictEqual([
        assistant([{ type: "text", text: "r1" }]),
        assistant([{ type: "text", text: "r2" }]),
        user("U1"),
        assistant([{ type: "text", text: "r3" }]),
        user("U2"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("put an input a reply saw before it even when an earlier input has a higher seq", () =>
    Effect.gen(function* () {
      expect(
        yield* messagesFor([
          input(5, "U1"),
          input(3, "U2"),
          replied(6, 4, [{ type: "text", text: "r1" }]),
        ]),
      ).toStrictEqual([user("U2"), assistant([{ type: "text", text: "r1" }]), user("U1")]);
    }).pipe(Effect.scoped),
  );

  it.effect("put a result whose call no reply made first", () =>
    Effect.gen(function* () {
      expect(yield* messagesFor([input(1, "U1"), toolResult(2, "c9", "stray")])).toStrictEqual([
        result("c9", false, "stray"),
        user("U1"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("move an input a reply saw after a later reply that did not see it", () =>
    Effect.gen(function* () {
      expect(
        yield* messagesFor([
          input(5, "U1"),
          replied(6, 9, [{ type: "text", text: "r1" }]),
          replied(7, 2, [{ type: "text", text: "r2" }]),
        ]),
      ).toStrictEqual([
        assistant([{ type: "text", text: "r1" }]),
        assistant([{ type: "text", text: "r2" }]),
        user("U1"),
      ]);
    }).pipe(Effect.scoped),
  );
});
