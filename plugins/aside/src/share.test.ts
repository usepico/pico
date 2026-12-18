import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { AsideApi, ThreadId } from "@usepico/aside/api";
import { Actions } from "@usepico/kernel-api";
import {
  afterA,
  ask,
  asides,
  failureOf,
  call,
  readAll,
  render,
  replyWith,
  S1,
  said,
  settle,
  text,
  texts,
  untilRunEnds,
  user,
  withKernel,
  type Kit,
} from "../test/aside.ts";

const share = (thread: ThreadId, note?: string) =>
  Actions.call(AsideApi.actions.share, {
    session: S1,
    thread,
    ...(note === undefined ? {} : { note }),
  });

// S1 after A, with one exchange in a thread: q1 answered a1. Returns the thread and the request
// that asked q1.
const withExchange = (kit: Kit) =>
  Effect.gen(function* () {
    yield* afterA(kit);
    const asking = yield* Effect.forkChild(ask("q1"));
    const request = yield* kit.answer(text("a1"));
    const output = yield* Fiber.join(asking);
    if (output._tag !== "Answered") return yield* Effect.die(`ask answered ${output._tag}`);
    return { thread: output.thread, asked: request };
  });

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

  it.effect("refuses the tool calls of the share's reply and sends the text of the next", () =>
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
