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
  rule,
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
        made: yield* isDirectory(`${data}/${S1}`),
        after: content === undefined ? undefined : yield* readBytes(index),
      };
    }),
  ).pipe(Effect.map(({ value }) => value));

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
    "is the last message, the file's path then its lines; of a file over 8192 bytes, the newest whole lines as they lie in the file up to 8192 bytes under a line that counts them; left out while INDEX.md is missing or blank",
    () =>
      Effect.gen(function* () {
        const capped = utf8(`${lines(1, 205).join("\n")}\n`);
        const last = `- 082 ${"x".repeat(85)}`;
        const exact = `${[...lines(1, 81), last].join("\n")}\n`;
        const newest = "x".repeat(8192);
        expect([capped.length, utf8(exact).length]).toStrictEqual([20500, 8192]);
        const cases: ReadonlyArray<
          readonly [string | Uint8Array | undefined, ((index: string) => string) | undefined]
        > = [
          [undefined, undefined],
          ["", undefined],
          ["\n  \n", undefined],
          [
            "- a.ts — where? here\n- b.ts — why? because\n- c\n",
            (index) => `${index}\n- a.ts — where? here\n- b.ts — why? because\n- c`,
          ],
          [capped, (index) => [`${index}, newest 81 of 205 lines`, ...lines(125, 205)].join("\n")],
          [exact, (index) => [index, ...lines(1, 81), last].join("\n")],
          [`old\n${newest}`, (index) => `${index}, newest 1 of 2 lines\n${newest}`],
          [`old\n${newest}\n`, (index) => `${index}, newest 0 of 2 lines`],
        ];
        const sent = yield* Effect.forEach(cases, ([content, notice]) =>
          Effect.map(firstRequest(content), (got) => ({ ...got, notice: notice?.(got.index) })),
        );
        expect(sent.map(({ messages }) => messages)).toStrictEqual(
          sent.map(({ notice }) => [
            user("U1"),
            ...(notice === undefined ? [] : [user(`[from pico/prune]\n${notice}`)]),
          ]),
        );
        expect(sent[0]?.made).toBe(true);
        expect(sent[4]?.after).toStrictEqual(capped);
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
        expect(seen.map(({ system }) => system)).toStrictEqual(seen.map(() => [rule(index)]));
        expect(warnings).toStrictEqual(
          seen.map(() => `unable to read '${index}': ${reason}; leaving it out of the request`),
        );
      }).pipe(Effect.scoped),
  );
});
