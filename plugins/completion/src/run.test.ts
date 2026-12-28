import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import * as Schema from "effect/Schema";
import { CompletionEntry, runRefusingTools } from "@usepico/completion/api";
import { LoopApi } from "@usepico/loop/api";
import { ToolName } from "@usepico/models/api";
import {
  call,
  completions,
  create,
  fable,
  failureOf,
  lpstat,
  readAll,
  rejected,
  render,
  replyWith,
  run,
  S1,
  S9,
  settle,
  text,
  usage,
  user,
  untilCompletions,
  untilRunEnds,
  withKernel,
} from "../test/completion.ts";

describe("pico/completion/run", () => {
  it.effect(
    "sends the provider exactly model, system, tools, messages and cacheKey as given, answers its reply with the tool call in it, runs no tool, and writes one completion entry with the purpose, the model and the reply's usage",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const before = yield* readAll();
          const request = {
            model: fable,
            system: ["You review tool calls."],
            tools: [lpstat],
            messages: [user("may I run lpstat?")],
            cacheKey: "guard-1",
          };
          yield* TestClock.adjust(1000);
          const calling = yield* Effect.forkChild(run(request));
          yield* settle;
          yield* TestClock.adjust(500);
          const sent = yield* kit.answer(replyWith([call("toolu_1")]));
          expect(sent).toStrictEqual(request);
          expect(yield* Fiber.join(calling)).toStrictEqual({
            _tag: "Reply",
            model: fable,
            content: [{ type: "call", id: "toolu_1", name: ToolName.make("lpstat"), input: {} }],
            stop: "end",
            usage,
          });
          expect(kit.ran).toStrictEqual([]);
          const after = yield* readAll();
          expect(after.slice(before.length)).toMatchObject([
            {
              kind: "completion",
              at: 1500,
              data: { purpose: "guard", model: fable, usage, startedAt: 1000 },
            },
          ]);
          expect(completions(after).every(Schema.is(CompletionEntry))).toBe(true);
          expect(kit.seen).toHaveLength(1);
        }),
      ),
  );

  it.effect("sends only the fields the caller gave", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const calling = yield* Effect.forkChild(run({ model: fable, messages: [user("hi")] }));
        const sent = yield* kit.answer(text("hello"));
        yield* Fiber.join(calling);
        expect(Object.keys(sent).toSorted()).toStrictEqual(["messages", "model"]);
      }),
    ),
  );

  it.effect(
    "answers the same Error pico/models/reply answers and writes one completion entry with the purpose, the model and the error",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          yield* TestClock.adjust(1000);
          const calling = yield* Effect.forkChild(run({ model: fable, messages: [user("hi")] }));
          yield* settle;
          yield* TestClock.adjust(500);
          yield* kit.answer(rejected("no credit"));
          expect(yield* Fiber.join(calling)).toStrictEqual(rejected("no credit"));
          const entries = completions(yield* readAll());
          expect(entries).toStrictEqual([
            {
              purpose: "guard",
              model: fable,
              error: { _tag: "Rejected", message: "no credit" },
              startedAt: 1000,
            },
          ]);
          expect(entries.every(Schema.is(CompletionEntry))).toBe(true);
        }),
      ),
  );

  it.effect(
    "fails with the message pico/models/reply fails with, as when it refuses the model, and writes nothing",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            const failure = yield* failureOf(run({ model: fable, messages: [user("hi")] }));
            expect(failure.message).toBe("no provider has claude-fable-5");
            expect(kit.seen).toStrictEqual([]);
            expect(completions(yield* readAll())).toStrictEqual([]);
          }),
        { refuse: "no provider has claude-fable-5" },
      ),
  );

  it.effect("answers NoSession for a session that does not exist, and sends no request", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        expect(yield* run({ session: S9, model: fable, messages: [user("hi")] })).toStrictEqual({
          _tag: "NoSession",
        });
        expect(kit.seen).toStrictEqual([]);
      }),
    ),
  );

  it.effect("times out with the message of pico/models/reply, whose own 10 minutes it leaves", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const calling = yield* Effect.forkChild(
          failureOf(run({ model: fable, messages: [user("hi")] })),
        );
        yield* kit.next;
        yield* TestClock.adjust(Duration.minutes(10));
        expect((yield* Fiber.join(calling)).message).toBe("pico/models/reply timed out after 10m");
        expect(completions(yield* readAll())).toStrictEqual([]);
      }),
    ),
  );

  it.effect("refuses an empty purpose", () =>
    withKernel(() =>
      Effect.gen(function* () {
        yield* create();
        yield* failureOf(run({ purpose: "", model: fable, messages: [user("hi")] }));
      }),
    ),
  );

  it.effect(
    "answers NoSession and writes nothing when the session is deleted while the request is out",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const calling = yield* Effect.forkChild(run({ model: fable, messages: [user("hi")] }));
          const held = yield* kit.next;
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          yield* kit.reply(held, text("late"));
          expect(yield* Fiber.join(calling)).toStrictEqual({ _tag: "NoSession" });
          expect(yield* readAll()).toStrictEqual([]);
        }),
      ),
  );

  it.effect("cancels the request and writes nothing when the caller stops waiting", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const calling = yield* Effect.forkChild(run({ model: fable, messages: [user("hi")] }));
        yield* kit.next;
        yield* Fiber.interrupt(calling);
        expect(kit.interrupted()).toBe(1);
        yield* settle;
        expect(completions(yield* readAll())).toStrictEqual([]);
      }),
    ),
  );

  it.effect(
    "writes the entry of a reply that has arrived even when the caller stops waiting",
    () => {
      let calling: Fiber.Fiber<unknown, unknown> | undefined;
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            calling = yield* Effect.forkChild(run({ model: fable, messages: [user("hi")] }));
            yield* kit.answer(text("done"));
            expect(Exit.isFailure(yield* Fiber.await(calling))).toBe(true);
            expect(completions(yield* untilCompletions(1))).toHaveLength(1);
          }),
        {
          beforeWrite: Effect.gen(function* () {
            const stopping = calling;
            if (stopping === undefined) return;
            yield* Effect.forkDetach(Fiber.interrupt(stopping));
            yield* settle;
          }),
        },
      );
    },
  );

  it.effect(
    "writes its entry between a run's reply and its tool's result, and the run then stores the result, asks the model again and ends Done, with the entry left out of the requests",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* create();
            yield* kit.send(1, "check the queue");
            yield* kit.answer(replyWith([call("toolu_q")]));
            const release = yield* kit.holding("toolu_q");
            const rendered = yield* render();
            const calling = yield* Effect.forkChild(
              run({ model: fable, messages: [user("review lpstat")] }),
            );
            yield* kit.answer(text("fine"));
            yield* Fiber.join(calling);
            expect(yield* render()).toStrictEqual(rendered);
            yield* release;
            const next = yield* kit.answer(text("the queue is empty"));
            const entries = yield* untilRunEnds(1);
            expect(entries.map(({ kind }) => kind).slice(-5)).toStrictEqual([
              "model-result",
              "completion",
              "tool-result",
              "model-result",
              "run-end",
            ]);
            expect(entries.at(-1)?.data).toMatchObject({ _tag: "Done" });
            expect(next.messages.map(({ role }) => role)).toStrictEqual([
              "user",
              "assistant",
              "result",
            ]);
          }),
        { held: ["toolu_q"] },
      ),
  );
});

describe("runRefusingTools", () => {
  const request = { session: S1, purpose: "summary", model: fable, messages: [user("go")] };

  it.effect("sends one request when the reply calls no tool, and answers that reply", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const sending = yield* Effect.forkChild(runRefusingTools(request, "no tools here"));
        yield* kit.answer(text("done"));
        expect(yield* Fiber.join(sending)).toStrictEqual(text("done"));
        expect(kit.seen).toHaveLength(1);
        expect(completions(yield* readAll())).toHaveLength(1);
      }),
    ),
  );

  it.effect(
    "answers each call of a reply as failed with the caller's text, sends the request once more with the reply and those results after the messages, and answers the second reply, which may call tools too",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* create();
          const sending = yield* Effect.forkChild(runRefusingTools(request, "no tools here"));
          const calling = replyWith([call("toolu_1"), call("toolu_2")]);
          yield* kit.answer(calling);
          const second = yield* kit.answer(calling);
          expect(yield* Fiber.join(sending)).toStrictEqual(calling);
          expect(second.messages).toStrictEqual([
            user("go"),
            { role: "assistant", model: fable, parts: calling.content },
            ...["toolu_1", "toolu_2"].map((id) => ({
              role: "result",
              call: id,
              failed: true,
              parts: [{ type: "text", text: "no tools here" }],
            })),
          ]);
          expect(kit.seen).toHaveLength(2);
          expect(completions(yield* readAll())).toHaveLength(2);
          expect(kit.ran).toStrictEqual([]);
        }),
      ),
  );

  it.effect("fails with the model's message when the provider answers an error", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* create();
        const sending = yield* Effect.forkChild(
          failureOf(runRefusingTools(request, "no tools here")),
        );
        yield* kit.answer(rejected("no credit"));
        expect((yield* Fiber.join(sending)).message).toBe("the model call failed: no credit");
      }),
    ),
  );

  it.effect("answers NoSession for a session that does not exist, sending no request", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        expect(yield* runRefusingTools({ ...request, session: S9 }, "no tools here")).toStrictEqual(
          { _tag: "NoSession" },
        );
        expect(kit.seen).toStrictEqual([]);
      }),
    ),
  );
  it("reads a completion entry written without startedAt, a reply or an error", () => {
    const old = [
      { purpose: "guard", model: fable, usage },
      { purpose: "guard", model: fable, error: { _tag: "Rejected", message: "no credit" } },
    ];
    expect(old.map((entry) => Schema.is(CompletionEntry)(entry))).toStrictEqual([true, true]);
  });
});
