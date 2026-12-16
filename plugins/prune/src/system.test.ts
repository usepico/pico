import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { Seq } from "@usepico/transcript/api";
import {
  assistant,
  call,
  create,
  fable,
  input,
  replyWith,
  result,
  S1,
  said,
  send,
  text,
  untilRunEnds,
  user,
  withSession,
  writeText,
} from "../test/prune.ts";

const rule = (path: string) =>
  [
    "# Ended runs",
    "A run starts at a user message and ends at your last reply to it. When a run completes, later requests keep only the user messages and the last reply of that run and every run before it. Write each last reply so the next run can rely on it alone.",
    `Before that reply, append to ${path} one line per finding the reply leaves out: \`- <paths> — <question>? <answer>\`. Each request ends with this file's newest lines.`,
  ].join("\n");

const late = InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M");

// An extend handler of test/ui, which sorts after pico/prune: it appends a system part of priority 450
// and an input entry.
const appendingLate = () =>
  Hooks.on(
    LoopApi.hooks.request,
    (request) =>
      Effect.succeed({
        ...request,
        system: [...request.system, { priority: 450, text: "late" }],
        entries: [
          ...request.entries,
          {
            seq: Seq.make((request.entries.at(-1)?.seq ?? -1) + 1),
            kind: "input",
            key: late,
            data: { from: PluginName.make("test/ui"), notice: true, text: "late" },
          } satisfies LoopEntry,
        ],
      }),
    { stage: "extend" },
  );

// An init handler of test/ui that appends an input entry at the highest seq, so pico/prune's extend
// handler fails when it numbers its INDEX notice one past it.
const lastSeq = InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5N");
const appendingLastSeq = () =>
  Hooks.on(
    LoopApi.hooks.request,
    (request) =>
      Effect.succeed({
        ...request,
        entries: [
          ...request.entries,
          {
            seq: Seq.make(Number.MAX_SAFE_INTEGER),
            kind: "input",
            key: lastSeq,
            data: { from: PluginName.make("test/ui"), notice: true, text: "last" },
          } satisfies LoopEntry,
        ],
      }),
    { stage: "init" },
  );

describe("the system part pico/prune adds", () => {
  it.effect("is the rule for ended runs, naming the session's INDEX.md", () =>
    Effect.gen(function* () {
      const { value, seen } = yield* withSession(({ answer, index }) =>
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
          yield* answer(text("好"));
          return index;
        }),
      );
      expect(seen.map(({ system }) => system)).toStrictEqual([[rule(value)]]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/prune's request handler", () => {
  it.effect(
    "gives its system part priority 500 and appends its INDEX notice in extend, so the part comes after one of priority 450 and the notice before an entry a later extend handler appends",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(
          ({ answer, index }) =>
            Effect.gen(function* () {
              yield* writeText(index, "- a\n");
              yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
              yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
              yield* answer(text("好"));
              return index;
            }),
          { more: appendingLate },
        );
        expect(seen.map(({ system }) => system)).toStrictEqual([["late", rule(value)]]);
        expect(seen.map(({ messages }) => messages)).toStrictEqual([
          [user("U1"), user(`[from pico/prune]\n${value}\n- a`), user("[from test/ui]\nlate")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends two requests of one run the same system parts and, before the INDEX notice, the earlier request's messages",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(({ answer, index }) =>
          Effect.gen(function* () {
            yield* writeText(index, "- a\n");
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
            yield* answer(text("R1"));
            yield* untilRunEnds(S1, 1);
            yield* Actions.call(send, { session: S1, id: input(2), text: "U2" });
            yield* answer(replyWith([call("c1")]));
            yield* answer(text("R2"));
            yield* untilRunEnds(S1, 2);
            return index;
          }),
        );
        const [, first, second] = seen;
        const index = user(`[from pico/prune]\n${value}\n- a`);
        expect(first?.messages.at(-1)).toStrictEqual(index);
        expect(second?.messages.at(-1)).toStrictEqual(index);
        const before = first?.messages.slice(0, -1) ?? [];
        expect(before).toHaveLength(3);
        expect(second?.messages.slice(0, before.length)).toStrictEqual(before);
        expect(second?.system).toStrictEqual(first?.system);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "drops no entry of a request whose extend handler failed, so the model gets the whole history without the rule",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(
          ({ answer, index, next }) =>
            Effect.gen(function* () {
              yield* writeText(index, "- a\n");
              yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
              yield* Actions.call(send, { session: S1, id: input(1), text: "U1" });
              yield* answer(replyWith([call("c1")]));
              yield* answer(text("R1"));
              yield* untilRunEnds(S1, 1);
              yield* Actions.call(send, { session: S1, id: input(2), text: "U2" });
              yield* next;
            }),
          { more: appendingLastSeq },
        );
        expect(seen.at(-1)?.system).toStrictEqual([]);
        expect(seen.at(-1)?.messages).toStrictEqual([
          user("U1"),
          assistant([call("c1")]),
          result("c1", false, "ok"),
          said("R1"),
          user("U2"),
          user("[from test/ui]\nlast"),
        ]);
      }).pipe(Effect.scoped),
  );
});
