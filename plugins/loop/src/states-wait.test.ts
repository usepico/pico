import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "@usepico/loop/api";
import { asUi, fable, I2, I3, S1, S2, scriptedModels, tempDir, watching } from "../test/loop.ts";

const { create } = LoopApi.actions;

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

describe("pico/loop/states wait", () => {
  it.effect(
    "gives wait the time of the run-end that left the session waiting and what its newest question says, keeps both through a notice, changes about when a run asks again and since when that run ends, drops wait at the answer, and gives the same after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const put = (session: typeof S1, ...entries: [NewEntry, ...Array<NewEntry>]) =>
          Actions.call(TranscriptApi.actions.write, { session, entries }).pipe(
            Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 })),
          );
        const lastAt = (session: typeof S1) =>
          Effect.map(
            Actions.call(TranscriptApi.actions.read, {
              session,
              order: "desc",
              limit: 1,
            }),
            ({ entries }) => entries[0]?.at ?? 0,
          );
        const start = { kind: "run-start", data: {} } as const;
        const waits = {
          kind: "run-end",
          data: { _tag: "WaitingForUser" },
        } as const;
        const notice = {
          kind: "input",
          key: I2,
          data: { from: "acme/jobs", text: "n", notice: true },
        } as const;
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row, current } = yield* watching;
            yield* Actions.call(create, {
              id: S1,
              cwd: "/tmp/w",
              model: fable,
            });
            yield* Actions.call(create, {
              id: S2,
              cwd: "/tmp/w",
              model: fable,
            });
            yield* TestClock.adjust("1 hour");
            yield* put(
              S1,
              start,
              {
                kind: "wait-for-user",
                data: { about: "Publish 2026.1231.1 to npm?" },
              },
              start,
            );
            const open = yield* row(S1, { needsUser: false, running: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, waits);
            const first = yield* lastAt(S1);
            const asked = yield* row(S1, { needsUser: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, notice, start, {
              kind: "wait-for-user",
              data: { about: "Which branch?" },
            });
            const reasked = yield* row(S1, { running: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, { kind: "run-end", data: { _tag: "Done" } });
            const noticed = yield* row(S1, { running: false });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, start, { kind: "wait-for-user", data: {} }, waits);
            const second = yield* lastAt(S1);
            const bare = yield* row(S1, {
              wait: { since: second, about: null },
            });
            yield* put(S2, start, { kind: "wait-for-user", data: {} }, waits);
            const none = yield* row(S2, { needsUser: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, {
              ...notice,
              key: I3,
              data: { from: "pico/ui", text: "ok" },
            });
            const answered = yield* row(S1, { needsUser: false });
            return {
              open,
              first,
              asked,
              reasked,
              noticed,
              second,
              bare,
              none,
              answered,
              current,
            };
          }),
          { dir },
        );
        expect(seen.open).not.toHaveProperty("wait");
        expect(seen.asked.wait).toStrictEqual({
          since: seen.first,
          about: "Publish 2026.1231.1 to npm?",
        });
        expect(seen.reasked.wait).toStrictEqual({
          since: seen.first,
          about: "Which branch?",
        });
        expect(seen.noticed.wait).toStrictEqual({
          since: seen.first,
          about: "Which branch?",
        });
        expect(seen.second).toBeGreaterThan(seen.first);
        expect(seen.bare.wait).toStrictEqual({
          since: seen.second,
          about: null,
        });
        expect(seen.none.wait?.about).toBeNull();
        expect(seen.answered).not.toHaveProperty("wait");
        const after = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            return [yield* row(S1, {}), yield* row(S2, {})];
          }),
          { dir },
        );
        expect(after[0]).not.toHaveProperty("wait");
        expect(after[1]?.wait).toStrictEqual(seen.none.wait);
      }).pipe(Effect.scoped),
  );
});
