import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import {
  asides,
  call,
  completions,
  failureOf,
  fable,
  readAll,
  render,
  replyWith,
  share,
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
          const notices = (yield* readAll(S1)).filter(
            ({ kind, data }) => kind === "input" && (data as { notice?: true }).notice === true,
          );
          expect(notices.map(({ data }) => (data as { start?: number }).start)).toStrictEqual([
            rendered.through,
          ]);
          expect(asides(yield* readAll(S1)).at(-1)).toStrictEqual({
            _tag: "Shared",
            thread,
            note: "room 4",
            text: message,
            input: output._tag === "Shared" ? output.input : undefined,
          });
        }),
      ),
  );

  it.effect(
    "refuses the tool calls of the share's reply, sends the text of the next, and records the usage of both calls in completion entries, not in its own",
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
          expect(completions(yield* readAll(S1)).slice(-2)).toStrictEqual(
            Array.from({ length: 2 }, () => ({
              purpose: "aside",
              model: fable,
              usage: { input: 10, output: 5, cacheRead: 3, cacheWrite: 1 },
            })),
          );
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
});
