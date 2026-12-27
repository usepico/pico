import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asUi, fable, S1, S2, scriptedModels } from "../test/loop.ts";

const failed = { _tag: "Error", model: fable, error: { _tag: "Rejected", message: "no" }, seen: 0 };
const replied = (input: number) => ({
  _tag: "Reply",
  model: fable,
  content: [],
  stop: "end",
  usage: { input, output: 2, cacheRead: 3, cacheWrite: 4 },
  seen: 0,
});

const write = (session: typeof S1, data: Schema.Json, count = 1) => {
  const entry = { kind: "model-result", data } as const;
  return Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [entry, ...Array.from({ length: count - 1 }, () => entry)],
  });
};

describe("pico/loop/usage", () => {
  it.effect(
    "answers a record for each reply with usage, never one for a request that failed, however many failures come before it, and [] after the last",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const answers = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/work/one", model: fable });
            yield* Actions.call(LoopApi.actions.create, { id: S2, cwd: "/work/two", model: fable });
            yield* write(S1, failed, 250);
            const [one] = yield* Actions.call(LoopApi.actions.usage, { after: null });
            yield* write(S2, replied(11));
            yield* write(S1, replied(22));
            const read = (after: string | null) => Actions.call(LoopApi.actions.usage, { after });
            const all = yield* read(null);
            const next = yield* read(all[0]?.id ?? null);
            const end = yield* read(all[1]?.id ?? null);
            return { one, all, next, end };
          }),
        );
        expect(answers.one).toBeUndefined();
        expect(answers.all).toMatchObject([
          {
            session: S2,
            cwd: "/work/two",
            purpose: "chat",
            model: fable,
            usage: { input: 11, output: 2, cacheRead: 3, cacheWrite: 4 },
          },
          {
            session: S1,
            cwd: "/work/one",
            purpose: "chat",
            model: fable,
            usage: { input: 22, output: 2, cacheRead: 3, cacheWrite: 4 },
          },
        ]);
        expect(answers.all.map(({ id }) => Number(id))).toStrictEqual(
          answers.all.map(({ id }) => Number(id)).toSorted((a, b) => a - b),
        );
        expect(answers.next).toStrictEqual([answers.all[1]]);
        expect(answers.end).toStrictEqual([]);
      }),
  );
});
