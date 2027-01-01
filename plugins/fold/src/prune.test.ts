import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi, type LoopEntry } from "@usepico/loop/api";
import { ToolName } from "@usepico/models/api";
import { ToolsApi } from "@usepico/tools/api";
import { SessionId, TranscriptApi, Seq } from "@usepico/transcript/api";
import {
  assistant,
  call,
  create,
  fable,
  input,
  interrupt,
  ledgerRule,
  notify,
  readAll,
  replyWith,
  result,
  rule,
  S1,
  said,
  send,
  text,
  untilRunEnds,
  user,
  withSession,
} from "../test/prune.ts";

const start = Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });

const sendText = (nth: number, words: string) =>
  Actions.call(send, { session: S1, id: input(nth), text: words });

const thinking = { type: "thinking", text: "先查打印队列" } as const;

const spy = (stage: "extend" | "final", into: Array<ReadonlyArray<LoopEntry>>) =>
  Hooks.on(
    LoopApi.hooks.request,
    (request) => Effect.sync(() => (into.push(request.entries), request)),
    { stage },
  );

const rows = (entries: ReadonlyArray<{ readonly seq: number; readonly kind: string }> = []) =>
  entries.map(({ seq, kind }) => `${seq} ${kind}`);

describe("pico/fold", () => {
  it.effect(
    "keeps the inputs, foreign entries and last text reply of each run up to the last that ended Done, at their seqs, and every entry after it, so a run of calls alone leaves its input and a run before any Done stays whole with its calls and native data; drops entries in filter and writes none",
    () =>
      Effect.gen(function* () {
        const extended: Array<ReadonlyArray<LoopEntry>> = [];
        const passed: Array<ReadonlyArray<LoopEntry>> = [];
        const { value, seen } = yield* withSession(
          ({ answer, held, next }) =>
            Effect.gen(function* () {
              yield* start;
              yield* sendText(1, "U1");
              yield* answer(replyWith([call("c0")]));
              yield* held;
              yield* Actions.call(interrupt, { session: S1 });
              yield* untilRunEnds(S1, 1);
              yield* sendText(2, "U2");
              yield* answer(
                replyWith([thinking, { type: "text", text: "x" }, call("c1")], { signed: "R0" }),
              );
              yield* answer(replyWith([thinking, { type: "text", text: "c1" }], { signed: "R1" }));
              yield* untilRunEnds(S1, 2);
              yield* Actions.call(TranscriptApi.actions.write, {
                session: S1,
                entries: [{ kind: "acme-note", data: { x: 1 } }],
              });
              yield* sendText(3, "U3");
              yield* answer(replyWith([{ type: "text", text: "a" }, call("c4")], { signed: "R2" }));
              yield* answer(replyWith([{ type: "text", text: "b" }, call("c5")]));
              yield* answer(replyWith([call("c2")]));
              yield* held;
              yield* Actions.call(interrupt, { session: S1 });
              yield* untilRunEnds(S1, 3);
              yield* sendText(4, "U4");
              yield* answer(text("c3"));
              yield* untilRunEnds(S1, 4);
              yield* sendText(5, "U5");
              yield* next;
              return yield* readAll(S1);
            }),
          { more: () => Effect.andThen(spy("extend", extended), spy("final", passed)) },
        );
        const r1 = [
          user("U1"),
          assistant([call("c0")]),
          result("c0", true, "interrupted: the run ended"),
        ];
        const r2 = [
          user("U2"),
          assistant([thinking, { type: "text", text: "x" }, call("c1")], { signed: "R0" }),
          result("c1", false, "ok"),
        ];
        const r3 = [
          assistant([{ type: "text", text: "a" }, call("c4")], { signed: "R2" }),
          result("c4", false, "ok"),
          assistant([{ type: "text", text: "b" }, call("c5")]),
          result("c5", false, "ok"),
          assistant([call("c2")]),
          result("c2", true, "interrupted: the run ended"),
        ];
        const folded = [user("U1"), user("U2"), said("c1"), user("U3")];
        expect(seen.map(({ messages }) => messages)).toStrictEqual([
          [user("U1")],
          [...r1, user("U2")],
          [...r1, ...r2],
          folded,
          [...folded, ...r3.slice(0, 2)],
          [...folded, ...r3.slice(0, 4)],
          [...folded, ...r3, user("U4")],
          [...folded, said("b"), user("U4"), said("c3"), user("U5")],
        ]);
        expect(seen.map(({ system }) => system)).toStrictEqual(seen.map(() => [rule, ledgerRule]));
        expect(rows(value)).toStrictEqual([
          "1 model",
          "2 input",
          "3 run-start",
          "4 model-result",
          "5 run-end",
          "6 input",
          "7 run-start",
          "8 model-result",
          "9 tool-result",
          "10 model-result",
          "11 run-end",
          "12 acme-note",
          "13 input",
          "14 run-start",
          "15 model-result",
          "16 tool-result",
          "17 model-result",
          "18 tool-result",
          "19 model-result",
          "20 run-end",
          "21 input",
          "22 run-start",
          "23 model-result",
          "24 run-end",
          "25 input",
          "26 run-start",
        ]);
        expect(value.filter(({ kind }) => kind === "input").map(({ data }) => data)).toStrictEqual(
          ["U1", "U2", "U3", "U4", "U5"].map((words) => ({ from: "test/ui", text: words })),
        );
        expect(rows(extended.at(-1))).toStrictEqual(rows(value));
        expect(rows(passed.at(-1))).toStrictEqual([
          "2 input",
          "6 input",
          "10 model-result",
          "12 acme-note",
          "13 input",
          "17 model-result",
          "21 input",
          "23 model-result",
          "25 input",
          "26 run-start",
        ]);
        expect(passed.at(-1)?.[3]).toStrictEqual({
          seq: 12,
          kind: "acme-note",
          key: null,
          data: { x: 1 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a notice at its place: before the last reply of a folded run it came in during, and after a last reply written while it came in",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(({ answer, next, reply }) =>
          Effect.gen(function* () {
            yield* start;
            yield* sendText(1, "U1");
            const first = yield* next;
            yield* Actions.call(notify, {
              session: S1,
              id: input(2),
              text: "job 7 finished",
              start: Seq.make(0),
            });
            yield* reply(first, replyWith([call("c1")]));
            const second = yield* next;
            yield* Actions.call(notify, {
              session: S1,
              id: input(3),
              text: "job 8 finished",
              start: Seq.make(0),
            });
            yield* reply(second, text("c1"));
            yield* untilRunEnds(S1, 1);
            yield* answer(text("c2"));
            yield* untilRunEnds(S1, 2);
            yield* sendText(4, "U4");
            yield* next;
          }),
        );
        expect(seen.at(-1)?.messages).toStrictEqual([
          user("U1"),
          user("[from test/ui]\njob 7 finished"),
          said("c1"),
          user("[from test/ui]\njob 8 finished"),
          said("c2"),
          user("U4"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "drops no entry of a request whose system parts lack its rule, so the model gets the whole history",
    () =>
      Effect.gen(function* () {
        // acme/drop sorts before pico/fold, so its filter handler runs first.
        const dropping = Plugin.define(Plugin.api("acme/drop", {}), {
          setup: () =>
            Hooks.on(
              LoopApi.hooks.request,
              (request) =>
                Effect.succeed({
                  ...request,
                  system: request.system.filter(({ text }) => text !== rule),
                }),
              { stage: "filter" },
            ),
        });
        const { seen } = yield* withSession(
          ({ answer, next }) =>
            Effect.gen(function* () {
              yield* start;
              yield* sendText(1, "U1");
              yield* answer(replyWith([call("c1")]));
              yield* answer(text("R1"));
              yield* untilRunEnds(S1, 1);
              yield* sendText(2, "U2");
              yield* next;
            }),
          { plugins: [["drop", dropping]] },
        );
        expect(seen.at(-1)?.system).toStrictEqual([ledgerRule]);
        expect(seen.at(-1)?.messages).toStrictEqual([
          user("U1"),
          assistant([call("c1")]),
          result("c1", false, "ok"),
          said("R1"),
          user("U2"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the work of a run that ended WaitingForUser in the next request, also when the tool that waited was called through pico/tools/run by another tool",
    () =>
      Effect.gen(function* () {
        const AskerApi = Plugin.api("acme/asker", {
          actions: {
            ask: Action.define({
              description: "Ask the user.",
              input: Schema.Struct({ session: SessionId }),
              output: Schema.String,
            }),
            outer: Action.define({
              description: "Ask the user through pico/tools/run.",
              input: Schema.Struct({ session: SessionId }),
              output: Schema.String,
            }),
          },
        });
        const asker = Plugin.define(AskerApi, {
          requires: [ToolsApi, LoopApi],
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(
                ToolsApi.hooks.register,
                (groups) =>
                  Effect.succeed([
                    ...groups,
                    {
                      group: "asker",
                      description: "Ask the user",
                      tools: [
                        {
                          tool: "ask",
                          action: AskerApi.actions.ask.name,
                          mode: "eager" as const,
                          context: ["session" as const],
                        },
                        {
                          tool: "outer",
                          action: AskerApi.actions.outer.name,
                          mode: "eager" as const,
                          context: ["session" as const],
                        },
                      ],
                    },
                  ]),
                { stage: "extend" },
              );
              return {
                ask: {
                  run: ({ session }) =>
                    Effect.as(
                      Actions.call(LoopApi.actions["wait-for-user"], { session }),
                      "Asked.",
                    ),
                },
                outer: {
                  run: ({ session }) =>
                    Effect.map(
                      Actions.call(ToolsApi.actions.run, {
                        session,
                        cwd: "/tmp/w",
                        name: "ask",
                        input: {},
                      }),
                      String,
                    ),
                },
              };
            }),
        });
        const outer = { ...call("c9"), name: ToolName.make("outer") };
        const { seen } = yield* withSession(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* start;
              yield* sendText(1, "U1");
              yield* answer(replyWith([call("c1"), outer]));
              yield* untilRunEnds(S1, 1);
              yield* sendText(2, "U2");
              yield* answer(text("R2"));
              yield* untilRunEnds(S1, 2);
              yield* sendText(3, "U3");
              yield* answer(text("R3"));
              yield* untilRunEnds(S1, 3);
            }),
          {
            plugins: [["asker", asker]],
          },
        );
        const work = [
          user("U1"),
          assistant([call("c1"), outer]),
          result("c1", false, "ok"),
          result("c9", false, "Asked."),
        ];
        expect(seen.map(({ messages }) => messages)).toStrictEqual([
          [user("U1")],
          [...work, user("U2")],
          [user("U1"), user("U2"), said("R2"), user("U3")],
        ]);
      }).pipe(Effect.scoped),
  );
});
