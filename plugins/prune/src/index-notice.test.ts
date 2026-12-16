import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import {
  call,
  create,
  fable,
  input,
  isDirectory,
  readBytes,
  replyWith,
  S1,
  said,
  type Session,
  send,
  tempDir,
  text,
  untilRunEnds,
  user,
  warningsInto,
  withSession,
  writeText,
} from "../test/prune.ts";

// The messages of one request for U1 in a new session, with the session's INDEX.md holding content
// when content is given.
const firstRequest = (content?: string | Uint8Array) =>
  withSession(({ answer, index, data }: Session) =>
    Effect.gen(function* () {
      if (content !== undefined) yield* writeText(index, content);
      yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
      yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
      const sent = yield* answer(text("好"));
      return {
        messages: sent.messages,
        index,
        dir: `${data}/${S1}`,
        made: yield* isDirectory(`${data}/${S1}`),
        after: content === undefined ? undefined : yield* readBytes(index),
      };
    }),
  ).pipe(Effect.map(({ value }) => value));

const notice = (body: string) => user(`[from pico/prune]\n${body}`);

// Line n of an INDEX whose lines are each 100 bytes in UTF-8 with their newline: "- 007 ", 31
// three-byte characters, and the newline.
const line = (n: number) => `- ${String(n).padStart(3, "0")} ${"索".repeat(31)}`;

const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => line(from + at));

// The second run's request of a session whose first run ended Done after a call, with what each
// request's system ended with and the warnings logged; before the kernel starts, make puts something
// in the way of the session's INDEX.md under pico/prune's data directory.
const blockedSecondRequest = (make: (data: string) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    yield* make(`${root}/prune`);
    const warnings: Array<string> = [];
    const { value, seen } = yield* withSession(
      ({ answer, index }) =>
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
          yield* answer(replyWith([call("c1")]));
          yield* answer(text("c1"));
          yield* untilRunEnds(S1, 1);
          yield* Actions.call(send, { session: S1, id: input(2), text: "U2" });
          yield* answer(text("c2"));
          return index;
        }),
      {},
      root,
    ).pipe(Effect.provide(warningsInto(warnings)));
    return { index: value, seen, warnings };
  });

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("the INDEX notice pico/prune appends to each request", () => {
  it.effect(
    "is left out while the session's INDEX.md does not exist, and the session's directory exists after the request",
    () =>
      Effect.gen(function* () {
        const sent = yield* firstRequest();
        expect(sent.messages).toStrictEqual([user("U1")]);
        expect(sent.made).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("is left out while INDEX.md is empty or holds only blank lines", () =>
    Effect.gen(function* () {
      expect((yield* firstRequest("")).messages).toStrictEqual([user("U1")]);
      expect((yield* firstRequest("\n  \n")).messages).toStrictEqual([user("U1")]);
    }).pipe(Effect.scoped),
  );

  it.effect("is the last message: the file's path, then its lines", () =>
    Effect.gen(function* () {
      const sent = yield* firstRequest("- a.ts — where? here\n- b.ts — why? because\n- c\n");
      expect(sent.messages).toStrictEqual([
        user("U1"),
        notice(`${sent.index}\n- a.ts — where? here\n- b.ts — why? because\n- c`),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "of a file over 8192 bytes holds the newest whole lines whose bytes with their newlines total at most 8192, under a line that counts them, and leaves the file as it was",
    () =>
      Effect.gen(function* () {
        const file = utf8(`${lines(1, 205).join("\n")}\n`);
        expect(file.length).toBe(20500);
        const sent = yield* firstRequest(file);
        expect(sent.messages).toStrictEqual([
          user("U1"),
          notice([`${sent.index}, newest 81 of 205 lines`, ...lines(125, 205)].join("\n")),
        ]);
        expect(sent.after).toStrictEqual(file);
      }).pipe(Effect.scoped),
  );

  it.effect("of a file of 8192 bytes holds the whole file", () =>
    Effect.gen(function* () {
      const last = `- 082 ${"x".repeat(85)}`;
      const content = `${[...lines(1, 81), last].join("\n")}\n`;
      expect(utf8(content).length).toBe(8192);
      const sent = yield* firstRequest(content);
      expect(sent.messages).toStrictEqual([
        user("U1"),
        notice([sent.index, ...lines(1, 81), last].join("\n")),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "of a file over 8192 bytes counts the kept lines' bytes as they lie in the file, with a newline only where the file has one",
    () =>
      Effect.gen(function* () {
        const newest = "x".repeat(8192);
        const unended = yield* firstRequest(`old\n${newest}`);
        expect(unended.messages).toStrictEqual([
          user("U1"),
          notice(`${unended.index}, newest 1 of 2 lines\n${newest}`),
        ]);
        const ended = yield* firstRequest(`old\n${newest}\n`);
        expect(ended.messages).toStrictEqual([
          user("U1"),
          notice(`${ended.index}, newest 0 of 2 lines`),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("of a file whose newest line alone is over 8192 bytes holds no line", () =>
    Effect.gen(function* () {
      const sent = yield* firstRequest(`- old\n${"x".repeat(9000)}\n`);
      expect(sent.messages).toStrictEqual([
        user("U1"),
        notice(`${sent.index}, newest 0 of 2 lines`),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    {
      blocked: "the session's directory cannot be made",
      make: (data: string) => writeText(`${data}/${S1}`, "a file where the directory goes"),
      reason: "AlreadyExists",
    },
    {
      blocked: "INDEX.md cannot be read",
      make: (data: string) =>
        writeText(`${data}/${S1}/INDEX.md/x`, "a directory where the file goes"),
      reason: "BadResource",
    },
  ])(
    "is left out with a warning on each request while $blocked, and the request is still pruned and ends with the rule",
    ({ make, reason }) =>
      Effect.gen(function* () {
        const { index, seen, warnings } = yield* blockedSecondRequest(make);
        expect(seen.at(-1)?.messages).toStrictEqual([user("U1"), said("c1"), user("U2")]);
        const last = seen.map(({ system }) => system?.at(-1) ?? "");
        expect(last.map((part) => part.startsWith("# Ended runs\n"))).toStrictEqual([
          true,
          true,
          true,
        ]);
        expect(last.map((part) => part.includes(`append to ${index} one line`))).toStrictEqual([
          true,
          true,
          true,
        ]);
        expect(warnings).toStrictEqual(
          seen.map(() => `unable to read '${index}': ${reason}; leaving it out of the request`),
        );
      }).pipe(Effect.scoped),
  );
});
