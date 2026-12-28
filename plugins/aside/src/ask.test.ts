import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { AsideApi, ThreadId } from "@usepico/aside/api";
import { Actions } from "@usepico/kernel-api";
import { ToolCallId } from "@usepico/models/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  afterA,
  failureOf,
  ask,
  asides,
  completions,
  call,
  fable,
  lpstat,
  readAll,
  render,
  replyWith,
  S1,
  said,
  settle,
  share,
  system,
  text,
  texts,
  untilRunEnds,
  user,
  withKernel,
} from "../test/aside.ts";

const answered = <A extends { readonly _tag: string }>(output: A) =>
  output._tag === "Answered"
    ? Effect.succeed(output as Extract<A, { readonly _tag: "Answered" }>)
    : Effect.die(`ask answered ${output._tag}`);

describe("pico/aside/ask", () => {
  it.effect(
    "sends the render's tail as one user message after the conversation and before the thread's earlier exchanges and the question",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* afterA(kit);
            const first = yield* Effect.forkChild(ask("q1"));
            yield* kit.answer(text("a1"));
            const { thread } = yield* answered(yield* Fiber.join(first));
            const rendered = yield* render();
            expect(rendered.tail).toStrictEqual(["state: printer idle"]);
            const second = yield* Effect.forkChild(ask("q2", thread));
            const request = yield* kit.answer(text("a2"));
            yield* Fiber.join(second);
            expect(request.tail).toBeUndefined();
            expect(texts(request.messages)).toStrictEqual([
              "A",
              "reply to A",
              "state: printer idle",
              expect.stringContaining("q1"),
              "a1",
              expect.stringContaining("q2"),
            ]);
          }),
        { tail: "state: printer idle" },
      ),
  );

  it.effect(
    "sends the request pico/loop/render answers with one user message holding the question appended, and model, system, tools and cacheKey as rendered, then answers Answered with a new thread and the reply's text, and writes one aside entry with the question, the answer and render's through, and one completion entry with the reply's usage",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* afterA(kit);
          const rendered = yield* render();
          const asking = yield* Effect.forkChild(ask("which printer is it?"));
          const request = yield* kit.answer(text("the one in room 4"));
          const output = yield* Fiber.join(asking);
          expect(request.model).toStrictEqual(rendered.model);
          expect(request.system).toStrictEqual(rendered.system);
          expect(request.system).toStrictEqual([system]);
          expect(request.tools).toStrictEqual(rendered.tools);
          expect(request.tools).toStrictEqual([lpstat]);
          expect(request.cacheKey).toBe(rendered.cacheKey);
          expect(request.messages.slice(0, -1)).toStrictEqual(rendered.messages);
          expect(request.messages.slice(0, -1)).toStrictEqual([user("A"), said("reply to A")]);
          const last = request.messages.at(-1);
          expect(last?.role).toBe("user");
          const instruction = texts(request.messages).at(-1);
          expect(instruction).toContain("which printer is it?");
          expect(instruction).toContain("aside");
          expect(instruction).toContain("Tools are not available");
          const { thread } = yield* answered(output);
          expect(output).toStrictEqual({
            _tag: "Answered",
            thread,
            answer: "the one in room 4",
          });
          expect(ThreadId.make(thread)).toBe(thread);
          expect(asides(yield* readAll(S1))).toStrictEqual([
            {
              _tag: "Asked",
              thread,
              question: "which printer is it?",
              answer: "the one in room 4",
              through: rendered.through,
            },
          ]);
          expect(completions(yield* readAll(S1)).at(-1)).toStrictEqual({
            purpose: "aside",
            model: fable,
            usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 },
          });
        }),
      ),
  );

  it.effect(
    "sends a follow-up with the current render, the thread's earlier exchanges in order, then the question, and leaves out other threads, and starts a new thread without reading the session's earlier asides",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* afterA(kit);
          const first = yield* Effect.forkChild(ask("q1"));
          const firstRequest = yield* kit.answer(text("a1"));
          const { thread } = yield* answered(yield* Fiber.join(first));
          const before = kit.asideReads();
          const other = yield* Effect.forkChild(ask("other question"));
          yield* kit.answer(text("other answer"));
          yield* Fiber.join(other);
          expect(kit.asideReads()).toBe(before);
          yield* kit.send(2, "B");
          yield* kit.answer(text("reply to B"));
          yield* untilRunEnds(S1, 2);
          const rendered = yield* render();
          const second = yield* Effect.forkChild(ask("q2", thread));
          const request = yield* kit.answer(text("a2"));
          expect(yield* Fiber.join(second)).toStrictEqual({
            _tag: "Answered",
            thread,
            answer: "a2",
          });
          expect(kit.asideReads()).toBeGreaterThan(before);
          expect(rendered.messages).toStrictEqual([
            user("A"),
            said("reply to A"),
            user("B"),
            said("reply to B"),
          ]);
          expect(request.messages).toStrictEqual([
            ...rendered.messages,
            firstRequest.messages.at(-1),
            said("a1"),
            expect.objectContaining({ role: "user" }),
          ]);
          expect(texts(request.messages).at(-1)).toContain("q2");
          expect(texts(request.messages).join("\n")).not.toContain("other");
        }),
      ),
  );

  it.effect("sends only the thread's newest 20 exchanges", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* afterA(kit);
        const first = yield* Effect.forkChild(ask("q1"));
        yield* kit.answer(text("a1"));
        const { thread } = yield* answered(yield* Fiber.join(first));
        const exchange = (nth: number) => ({
          kind: "aside",
          data: {
            _tag: "Asked",
            thread,
            question: `q${nth}`,
            answer: `a${nth}`,
            through: Seq.make(1),
          },
        });
        yield* Actions.call(TranscriptApi.actions.write, {
          session: S1,
          entries: [exchange(2), ...Array.from({ length: 19 }, (_, at) => exchange(at + 3))],
        });
        const next = yield* Effect.forkChild(ask("q22", thread));
        const request = yield* kit.answer(text("a22"));
        yield* Fiber.join(next);
        const answers = texts(request.messages.filter(({ role }) => role === "assistant"));
        expect(answers).toStrictEqual([
          "reply to A",
          ...Array.from({ length: 20 }, (_, at) => `a${at + 2}`),
        ]);
      }),
    ),
  );

  it.effect(
    "answers while the session's run waits on a tool call, and the run's next request holds nothing from the aside",
    () =>
      withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* afterA(kit);
            yield* kit.send(2, "check the queue");
            yield* kit.answer(replyWith([call("toolu_queue")]));
            const finish = yield* kit.held("toolu_queue");
            const rendered = yield* render();
            const asking = yield* Effect.forkChild(ask("is it jammed?"));
            const request = yield* kit.answer(text("probably not"));
            expect(yield* Fiber.join(asking)).toMatchObject({
              _tag: "Answered",
              answer: "probably not",
            });
            expect(request.messages.slice(0, -1)).toStrictEqual(rendered.messages);
            expect(asides(yield* readAll(S1))).toMatchObject([{ through: rendered.through }]);
            yield* finish("3 jobs queued");
            const next = yield* kit.answer(text("three jobs wait"));
            const entries = yield* untilRunEnds(S1, 2);
            expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
            const sent = texts(next.messages).join("\n");
            expect(sent).not.toContain("is it jammed?");
            expect(sent).not.toContain("probably not");
            expect(next.messages.at(-1)).toMatchObject({ role: "result", failed: false });
          }),
        { held: ["toolu_queue"] },
      ),
  );

  it.effect(
    "runs no tool the aside's reply calls: it answers each call with a failed result, asks once more, and stores only the question and the final answer, which is empty when that reply calls tools too",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* afterA(kit);
          const asking = yield* Effect.forkChild(ask("how many jobs wait?"));
          const first = yield* kit.answer(
            replyWith([{ type: "text", text: "let me look" }, call("toolu_aside")]),
          );
          const second = yield* kit.answer(text("fine"));
          const { thread } = yield* answered(yield* Fiber.join(asking));
          expect(second.messages.slice(0, first.messages.length)).toStrictEqual(first.messages);
          expect(second.messages.slice(first.messages.length)).toStrictEqual([
            {
              role: "assistant",
              model: fable,
              parts: [{ type: "text", text: "let me look" }, call("toolu_aside")],
            },
            {
              role: "result",
              call: ToolCallId.make("toolu_aside"),
              failed: true,
              parts: [{ type: "text", text: expect.stringContaining("not available") }],
            },
          ]);
          const [stored] = asides(yield* readAll(S1));
          expect(stored).toMatchObject({
            _tag: "Asked",
            question: "how many jobs wait?",
            answer: "fine",
          });
          expect(completions(yield* readAll(S1))).toStrictEqual(
            Array.from({ length: 2 }, () => ({
              purpose: "aside",
              model: fable,
              usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 },
            })),
          );
          const followUp = yield* Effect.forkChild(ask("and now?", thread));
          const request = yield* kit.answer(replyWith([call("toolu_one")]));
          yield* kit.answer(replyWith([call("toolu_two")]));
          expect(yield* Fiber.join(followUp)).toStrictEqual({
            _tag: "Answered",
            thread,
            answer: "",
          });
          expect(
            request.messages.flatMap(
              (message): ReadonlyArray<{ readonly type: string }> => message.parts,
            ),
          ).not.toContainEqual(expect.objectContaining({ type: "call" }));
          expect(request.messages.at(-2)).toStrictEqual(said("fine"));
          const last = yield* Effect.forkChild(ask("and then?", thread));
          const lastRequest = yield* kit.answer(text("two"));
          expect(yield* Fiber.join(last)).toStrictEqual({
            _tag: "Answered",
            thread,
            answer: "two",
          });
          expect(lastRequest.messages.at(-2)).toStrictEqual(said(""));
          yield* settle;
          expect(kit.seen).toHaveLength(6);
          expect(kit.ran).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "runs asks and shares on one thread one at a time, so each later one sees the earlier exchanges, and asks on another thread beside them",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* afterA(kit);
          const first = yield* Effect.forkChild(ask("q1"));
          const pending = yield* kit.next;
          const { thread } = yield* answered(
            yield* Effect.andThen(kit.reply(pending, text("a1")), Fiber.join(first)),
          );
          const second = yield* Effect.forkChild(ask("q2", thread));
          const secondRequest = yield* kit.next;
          const third = yield* Effect.forkChild(ask("q3", thread));
          const elsewhere = yield* Effect.forkChild(ask("q on another thread"));
          const elsewhereRequest = yield* kit.next;
          yield* settle;
          expect(kit.seen).toHaveLength(4);
          expect(texts(elsewhereRequest.input.messages).at(-1)).toContain("q on another thread");
          yield* kit.reply(elsewhereRequest, text("other"));
          yield* kit.reply(secondRequest, text("a2"));
          yield* Fiber.join(second);
          const thirdRequest = yield* kit.next;
          const sharing = yield* Effect.forkChild(share(thread));
          yield* settle;
          expect(kit.seen).toHaveLength(5);
          yield* kit.reply(thirdRequest, text("a3"));
          yield* Fiber.join(third);
          const shareRequest = yield* kit.answer(text("use room 4"));
          yield* kit.answer(text("ok"));
          const shared = yield* Fiber.join(sharing);
          yield* Fiber.join(elsewhere);
          expect(texts(thirdRequest.input.messages).slice(2)).toStrictEqual([
            expect.stringContaining("q1"),
            "a1",
            expect.stringContaining("q2"),
            "a2",
            expect.stringContaining("q3"),
          ]);
          expect(texts(shareRequest.messages).slice(2, -1)).toStrictEqual([
            expect.stringContaining("q1"),
            "a1",
            expect.stringContaining("q2"),
            "a2",
            expect.stringContaining("q3"),
            "a3",
          ]);
          expect(texts(shareRequest.messages).at(-1)).not.toContain("stressed");
          yield* untilRunEnds(S1, 2);
          expect(asides(yield* readAll(S1)).at(-1)).toStrictEqual({
            _tag: "Shared",
            thread,
            text: "use room 4",
            input: shared._tag === "Shared" ? shared.input : undefined,
          });
        }),
      ),
  );

  it.effect(
    "answers ask and share NoSession for a session pico/loop never made and NoThread for a thread the session has no exchange in, refuses a thread that is not a ULID, and calls no model",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const thread = ThreadId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QA");
          const noSession = { _tag: "NoSession" };
          expect(
            yield* Effect.all([ask("anyone?"), ask("anyone?", thread), share(thread)]),
          ).toStrictEqual([noSession, noSession, noSession]);
          yield* afterA(kit);
          const before = kit.seen.length;
          expect(yield* Effect.all([ask("anyone?", thread), share(thread)])).toStrictEqual([
            { _tag: "NoThread" },
            { _tag: "NoThread" },
          ]);
          const failure = yield* failureOf(
            Actions.call(AsideApi.actions.ask, {
              session: S1,
              thread: "room-4" as ThreadId,
              question: "which printer?",
            }),
          );
          expect(failure.message).toContain("ULID");
          yield* settle;
          expect(kit.seen).toHaveLength(before);
          expect(asides(yield* readAll(S1))).toStrictEqual([]);
        }),
      ),
  );

  it.effect("fails and writes nothing when the model call fails", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* afterA(kit);
        const asking = yield* Effect.forkChild(failureOf(ask("which printer?")));
        yield* kit.answer({
          _tag: "Error",
          model: fable,
          error: { _tag: "Rejected", message: "400 bad request" },
        });
        const failure = yield* Fiber.join(asking);
        expect(failure.message).toContain("400 bad request");
        expect(asides(yield* readAll(S1))).toStrictEqual([]);
      }),
    ),
  );
});
