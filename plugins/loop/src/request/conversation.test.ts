import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { isForeign, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  type ReplyInput,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { create, send } = LoopApi.actions;

const noResultText =
  "no result was recorded for this call, so it may have taken effect. Check before running it again.";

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

// entry moved above last, as a request handler must add it; a reply's seen moves with it.
const above = (last: Seq, entry: LoopEntry): LoopEntry => {
  const at = Seq.make(last + entry.seq);
  return !isForeign(entry) && entry.kind === "model-result"
    ? { ...entry, seq: at, data: { ...entry.data, seen: Seq.make(last + entry.data.seen) } }
    : { ...entry, seq: at };
};

// The messages the model gets when a request handler replaces the session's entries with these,
// moved above the session's newest seq.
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
          Hooks.on(
            LoopApi.hooks.request,
            (value) =>
              Effect.succeed({
                ...value,
                entries: entries.map((entry) => above(value.last, entry)),
              }),
            { stage: "init" },
          ),
      },
    );
    return request.messages;
  });

describe("the messages of a request handler's entries", () => {
  it.effect("answer a call with a run-end after it even when no run-start came before", () =>
    Effect.gen(function* () {
      expect(yield* messagesFor([replied(1, 0, [call("c1")]), resume(2), runEnd(3)])).toStrictEqual(
        [assistant([call("c1")]), result("c1", true, "interrupted: the run ended")],
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answer each call of an earlier reply that has no tool-result, as written before resume existed, with one result",
    () =>
      Effect.gen(function* () {
        expect(
          yield* messagesFor([
            runStart(1),
            replied(2, 1, [call("c1"), call("c2")]),
            resume(3),
            replied(4, 1, [{ type: "text", text: "后来" }]),
          ]),
        ).toStrictEqual([
          assistant([call("c1"), call("c2")]),
          result("c1", true, noResultText),
          result("c2", true, noResultText),
          assistant([{ type: "text", text: "后来" }]),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keep the text of a call the run went on past when the run ends Done and a later input comes",
    () =>
      Effect.gen(function* () {
        const written = [
          runStart(1),
          replied(2, 1, [call("c1"), call("c2")]),
          resume(3),
          replied(4, 1, [{ type: "text", text: "后来" }]),
        ];
        const closed = [
          assistant([call("c1"), call("c2")]),
          result("c1", true, noResultText),
          result("c2", true, noResultText),
          assistant([{ type: "text", text: "后来" }]),
        ];
        expect(yield* messagesFor(written)).toStrictEqual(closed);
        expect(
          yield* messagesFor([...written, runEnd(5), input(6, "again"), runStart(7)]),
        ).toStrictEqual([...closed, { role: "user", parts: [{ type: "text", text: "again" }] }]);
      }).pipe(Effect.scoped),
  );

  it.effect("drop a tool-result that comes after the reply that followed its call", () =>
    Effect.gen(function* () {
      expect(
        yield* messagesFor([
          runStart(1),
          replied(2, 1, [call("c1")]),
          replied(3, 1, [{ type: "text", text: "后来" }]),
          toolResult(4, "c1", "late"),
        ]),
      ).toStrictEqual([
        assistant([call("c1")]),
        result("c1", true, noResultText),
        assistant([{ type: "text", text: "后来" }]),
      ]);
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
          result("c2", true, noResultText),
          result("c4", true, noResultText),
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
      expect(
        yield* messagesFor([
          input(1, "U1"),
          input(9, "U9"),
          replied(10, 2, [{ type: "text", text: "r1" }]),
          input(7, "U7"),
          input(3, "U3"),
          replied(11, 3, [{ type: "text", text: "r2" }]),
          replied(12, 8, [{ type: "text", text: "r3" }]),
        ]),
      ).toStrictEqual([
        user("U1"),
        assistant([{ type: "text", text: "r1" }]),
        user("U3"),
        assistant([{ type: "text", text: "r2" }]),
        user("U7"),
        assistant([{ type: "text", text: "r3" }]),
        user("U9"),
      ]);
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
      expect(
        yield* messagesFor([
          input(1, "U1"),
          input(5, "U5"),
          replied(6, 9, [{ type: "text", text: "r1" }]),
          replied(7, 1, [{ type: "text", text: "r2" }]),
          replied(8, 0, [{ type: "text", text: "r3" }]),
        ]),
      ).toStrictEqual([
        assistant([{ type: "text", text: "r1" }]),
        assistant([{ type: "text", text: "r2" }]),
        assistant([{ type: "text", text: "r3" }]),
        user("U1"),
        user("U5"),
      ]);
    }).pipe(Effect.scoped),
  );
});
