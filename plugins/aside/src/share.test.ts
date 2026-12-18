import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ThreadId } from "@usepico/aside/api";
import {
  afterA,
  ask,
  asides,
  failureOf,
  call,
  readAll,
  render,
  share,
  replyWith,
  S1,
  said,
  settle,
  text,
  texts,
  untilRunEnds,
  user,
  withExchange,
  withKernel,
} from "../test/aside.ts";

const message = "Use the printer in room 4; room 3's is broken.";

describe("pico/aside/share", () => {
  it.effect(
    "asks the model for a message with the render, the thread and the note, sends its text with notify, and the session's next run reads it after [from pico/aside]",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { thread, asked } = yield* withExchange(kit);
          const rendered = yield* render();
          const sharing = yield* Effect.forkChild(share(thread, "room 4"));
          const request = yield* kit.answer(text(message));
          expect(request.messages).toStrictEqual([
            ...rendered.messages,
            asked.messages.at(-1),
            said("a1"),
            expect.objectContaining({ role: "user" }),
          ]);
          const instruction = texts(request.messages).at(-1);
          expect(instruction).toContain("agent working in the main conversation");
          expect(instruction).toContain("room 4");
          expect(request.system).toStrictEqual(rendered.system);
          expect(request.tools).toStrictEqual(rendered.tools);
          expect(request.model).toStrictEqual(rendered.model);
          expect(request.cacheKey).toBe(rendered.cacheKey);
          const run = yield* kit.answer(text("switching to room 4"));
          const output = yield* Fiber.join(sharing);
          expect(output).toStrictEqual({
            _tag: "Shared",
            text: message,
            input: { _tag: "Sent", seq: expect.any(Number) },
          });
          expect(run.messages).toStrictEqual([
            user("A"),
            said("reply to A"),
            user(`[from pico/aside]\n${message}`),
          ]);
          yield* untilRunEnds(S1, 2);
          expect(asides(yield* readAll(S1)).at(-1)).toStrictEqual({
            _tag: "Shared",
            thread,
            note: "room 4",
            text: message,
            input: output._tag === "Shared" ? output.input : undefined,
            usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 },
          });
        }),
      ),
  );

  it.effect("asks without the stressed line when no note is given", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        const { thread } = yield* withExchange(kit);
        const sharing = yield* Effect.forkChild(share(thread));
        const request = yield* kit.answer(text(message));
        yield* kit.answer(text("ok"));
        yield* Fiber.join(sharing);
        expect(texts(request.messages).at(-1)).not.toContain("stressed");
        const [, shared] = asides(yield* readAll(S1));
        expect(shared).not.toHaveProperty("note");
      }),
    ),
  );

  it.effect(
    "refuses the tool calls of the share's reply, sends the text of the next, and records the usage of both calls",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { thread } = yield* withExchange(kit);
          const sharing = yield* Effect.forkChild(share(thread));
          yield* kit.answer(replyWith([call("toolu_share")]));
          const second = yield* kit.answer(text(message));
          expect(second.messages.at(-1)).toMatchObject({ role: "result", failed: true });
          yield* kit.answer(text("ok"));
          expect(yield* Fiber.join(sharing)).toMatchObject({ _tag: "Shared", text: message });
          expect(kit.ran).toStrictEqual([]);
          expect(asides(yield* readAll(S1)).at(-1)).toMatchObject({
            _tag: "Shared",
            usage: { input: 20, output: 10, cacheRead: 6, cacheWrite: 2 },
          });
        }),
      ),
  );

  it.effect(
    "waits for an ask on the same thread, so the share's request holds the exchange that ask adds",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { thread } = yield* withExchange(kit);
          const asking = yield* Effect.forkChild(ask("q2", thread));
          const askRequest = yield* kit.next;
          const sharing = yield* Effect.forkChild(share(thread));
          yield* settle;
          expect(kit.seen).toHaveLength(3);
          yield* kit.reply(askRequest, text("a2"));
          yield* Fiber.join(asking);
          const request = yield* kit.answer(text(message));
          expect(texts(request.messages).slice(2, -1)).toStrictEqual([
            expect.stringContaining("q1"),
            "a1",
            expect.stringContaining("q2"),
            "a2",
          ]);
          yield* kit.answer(text("ok"));
          expect(yield* Fiber.join(sharing)).toMatchObject({ _tag: "Shared", text: message });
          yield* untilRunEnds(S1, 2);
        }),
      ),
  );

  it.effect("fails and sends nothing when the model writes no text", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        const { thread } = yield* withExchange(kit);
        const sharing = yield* Effect.forkChild(failureOf(share(thread)));
        yield* kit.answer(text(""));
        expect((yield* Fiber.join(sharing)).message).toContain("nothing was sent");
        yield* settle;
        const entries = yield* readAll(S1);
        expect(entries.filter(({ kind }) => kind === "input")).toHaveLength(1);
        expect(asides(entries)).toHaveLength(1);
      }),
    ),
  );

  it.effect(
    "answers NoSession for a session pico/loop never made and NoThread for a thread with no exchange, and calls no model",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const thread = ThreadId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QA");
          expect(yield* share(thread)).toStrictEqual({ _tag: "NoSession" });
          yield* afterA(kit);
          const before = kit.seen.length;
          expect(yield* share(thread)).toStrictEqual({ _tag: "NoThread" });
          yield* settle;
          expect(kit.seen).toHaveLength(before);
        }),
      ),
  );
});
