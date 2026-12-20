import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi, type LoopEntry } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  assistant,
  call,
  create,
  fable,
  input,
  interrupt,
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
  writeText,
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

describe("pico/prune", () => {
  it.effect(
    "keeps the inputs, foreign entries and last text reply of each run up to the last that ended Done, at their seqs, and every entry after it; drops entries in filter and writes none",
    () =>
      Effect.gen(function* () {
        const extended: Array<ReadonlyArray<LoopEntry>> = [];
        const passed: Array<ReadonlyArray<LoopEntry>> = [];
        const { value, seen } = yield* withSession(
          ({ answer, held, next, index }) =>
            Effect.gen(function* () {
              yield* writeText(index, "- a.ts — where? here\n");
              yield* start;
              yield* sendText(1, "U1");
              yield* answer(replyWith([thinking, call("c1")]));
              yield* answer(replyWith([thinking, { type: "text", text: "c1" }], { signed: "R1" }));
              yield* untilRunEnds(S1, 1);
              yield* Actions.call(TranscriptApi.actions.write, {
                session: S1,
                entries: [{ kind: "acme-note", data: { x: 1 } }],
              });
              yield* sendText(2, "U2");
              yield* answer(replyWith([{ type: "text", text: "a" }, call("c4")], { signed: "R2" }));
              yield* answer(replyWith([{ type: "text", text: "b" }, call("c5")]));
              yield* answer(replyWith([call("c2")]));
              yield* held;
              yield* Actions.call(interrupt, { session: S1 });
              yield* untilRunEnds(S1, 2);
              yield* sendText(3, "U3");
              yield* answer(text("c3"));
              yield* untilRunEnds(S1, 3);
              yield* sendText(4, "U4");
              yield* next;
              return { index, entries: yield* readAll(S1) };
            }),
          { more: () => Effect.andThen(spy("extend", extended), spy("final", passed)) },
        );
        const notice = user(`[from pico/prune]\n${value.index}\n- a.ts — where? here`);
        const r2 = [
          assistant([{ type: "text", text: "a" }, call("c4")], { signed: "R2" }),
          result("c4", false, "ok"),
          assistant([{ type: "text", text: "b" }, call("c5")]),
          result("c5", false, "ok"),
          assistant([call("c2")]),
          result("c2", true, "interrupted: the run ended"),
        ];
        expect([1, 5, 6].map((at) => seen[at]?.messages)).toStrictEqual([
          [user("U1"), assistant([thinking, call("c1")]), result("c1", false, "ok"), notice],
          [user("U1"), said("c1"), user("U2"), ...r2, user("U3"), notice],
          [
            user("U1"),
            said("c1"),
            user("U2"),
            said("b"),
            user("U3"),
            said("c3"),
            user("U4"),
            notice,
          ],
        ]);
        expect(seen.map(({ system }) => system)).toStrictEqual(seen.map(() => [rule(value.index)]));
        expect(rows(value.entries)).toStrictEqual([
          "1 model",
          "2 input",
          "3 run-start",
          "4 model-result",
          "5 tool-result",
          "6 model-result",
          "7 run-end",
          "8 acme-note",
          "9 input",
          "10 run-start",
          "11 model-result",
          "12 tool-result",
          "13 model-result",
          "14 tool-result",
          "15 model-result",
          "16 run-end",
          "17 input",
          "18 run-start",
          "19 model-result",
          "20 run-end",
          "21 input",
          "22 run-start",
        ]);
        expect(
          value.entries.filter(({ kind }) => kind === "input").map(({ data }) => data),
        ).toStrictEqual(
          ["U1", "U2", "U3", "U4"].map((words) => ({ from: "test/ui", text: words })),
        );
        expect(rows(extended.at(-1))).toStrictEqual([...rows(value.entries), "23 input"]);
        expect(rows(passed.at(-1))).toStrictEqual([
          "2 input",
          "6 model-result",
          "8 acme-note",
          "9 input",
          "13 model-result",
          "17 input",
          "19 model-result",
          "21 input",
          "22 run-start",
          "23 input",
        ]);
        expect(passed.at(-1)?.[2]).toStrictEqual({
          seq: 8,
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
            yield* Actions.call(notify, { session: S1, id: input(2), text: "job 7 finished" });
            yield* reply(first, replyWith([call("c1")]));
            const second = yield* next;
            yield* Actions.call(notify, { session: S1, id: input(3), text: "job 8 finished" });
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
});
