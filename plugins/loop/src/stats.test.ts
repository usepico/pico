import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asUi, fable, I1, S1, S2, scriptedModels } from "../test/loop.ts";

const jsonOf = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const write = (session: typeof S1, kind: string, data: Schema.Json, count = 1, key?: string) => {
  const entry = { kind, data, ...(key === undefined ? {} : { key }) } as const;
  return Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [entry, ...Array.from({ length: count - 1 }, () => entry)],
  });
};

const failed = {
  _tag: "Error",
  model: fable,
  error: { _tag: "Transient", message: "no" },
  seen: 0,
};
const replied = (input: number, startedAt?: number) => ({
  _tag: "Reply",
  model: fable,
  content: [],
  stop: "end",
  usage: { input, output: 2, cacheRead: 3, cacheWrite: 4 },
  seen: 0,
  ...(startedAt === undefined ? {} : { startedAt }),
});

describe("the read actions of pico/loop for pico/stats", () => {
  it.effect(
    "answer one record per input, ended run, model result and tool result, with the entry's time, null where the entry has no start or action, and nothing for entries that are not those kinds",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const answers = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/work/one", model: fable });
            yield* TestClock.setTime(1_000);
            yield* write(S1, "input", { from: "pico/ui", text: "hi" }, 1, I1);
            yield* TestClock.setTime(2_000);
            yield* write(S1, "run-start", {});
            yield* TestClock.setTime(3_000);
            yield* write(S1, "model-result", failed);
            yield* TestClock.setTime(4_000);
            yield* write(S1, "model-result", replied(22, 3_500));
            yield* TestClock.setTime(5_000);
            yield* write(S1, "tool-result", {
              call: "c1",
              failed: false,
              text: "SECRET",
              action: "acme/tool/run",
              startedAt: 4_200,
            });
            yield* write(S1, "tool-result", { call: "c2", failed: true, text: "lost" });
            yield* TestClock.setTime(6_000);
            yield* write(S1, "run-end", { _tag: "Failed", error: "SECRET" });
            yield* write(S1, "input", { from: "pico/sessions", text: "n", notice: true }, 1, "n");
            yield* TestClock.setTime(7_000);
            yield* write(S1, "run-start", {});
            yield* TestClock.setTime(8_000);
            yield* write(S1, "run-end", { _tag: "Done" });
            const read = {
              inputs: yield* Actions.call(LoopApi.actions.inputs, { after: null }),
              runs: yield* Actions.call(LoopApi.actions.runs, { after: null }),
              requests: yield* Actions.call(LoopApi.actions.requests, { after: null }),
              tools: yield* Actions.call(LoopApi.actions.tools, { after: null }),
            };
            return { read };
          }),
        );
        const { inputs, runs, requests, tools } = answers.read;
        expect(
          inputs.map(({ session, at, from, notice }) => ({ session, at, from, notice })),
        ).toStrictEqual([
          { session: S1, at: 1_000, from: "pico/ui", notice: false },
          { session: S1, at: 6_000, from: "pico/sessions", notice: true },
        ]);
        expect(
          runs.map(({ session, startedAt, endedAt, end }) => ({
            session,
            startedAt,
            endedAt,
            end,
          })),
        ).toStrictEqual([
          { session: S1, startedAt: 2_000, endedAt: 6_000, end: "Failed" },
          { session: S1, startedAt: 7_000, endedAt: 8_000, end: "Done" },
        ]);
        expect(
          requests.map(({ startedAt, at, purpose, model, usage, error }) => ({
            startedAt,
            at,
            purpose,
            model,
            usage,
            error,
          })),
        ).toStrictEqual([
          {
            startedAt: null,
            at: 3_000,
            purpose: "chat",
            model: fable,
            usage: null,
            error: "Transient",
          },
          {
            startedAt: 3_500,
            at: 4_000,
            purpose: "chat",
            model: fable,
            usage: { input: 22, output: 2, cacheRead: 3, cacheWrite: 4 },
            error: null,
          },
        ]);
        expect(
          tools.map(({ startedAt, at, action, failed }) => ({ startedAt, at, action, failed })),
        ).toStrictEqual([
          { startedAt: 4_200, at: 5_000, action: "acme/tool/run", failed: false },
          { startedAt: null, at: 5_000, action: null, failed: true },
        ]);
        expect(jsonOf(answers.read)).not.toContain("SECRET");
        expect(jsonOf(answers.read)).not.toContain("lost");
      }),
  );

  it.effect(
    "reads on past a page of entries that make no record, pages by the id of the last record, and answers [] after the last",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const answers = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/work/one", model: fable });
            yield* Actions.call(LoopApi.actions.create, { id: S2, cwd: "/work/two", model: fable });
            yield* write(S1, "model-result", { odd: true }, 250);
            const [none] = yield* Actions.call(LoopApi.actions.requests, { after: null });
            yield* write(S2, "model-result", replied(11));
            yield* write(S1, "model-result", replied(22));
            const read = (after: string | null) =>
              Actions.call(LoopApi.actions.requests, { after });
            const all = yield* read(null);
            return {
              none,
              all,
              next: yield* read(all[0]?.id ?? null),
              end: yield* read(all[1]?.id ?? null),
            };
          }),
        );
        expect(answers.none).toBeUndefined();
        expect(answers.all.map(({ session, usage }) => [session, usage?.input])).toStrictEqual([
          [S2, 11],
          [S1, 22],
        ]);
        expect(answers.next).toStrictEqual([answers.all[1]]);
        expect(answers.end).toStrictEqual([]);
      }),
  );
});
