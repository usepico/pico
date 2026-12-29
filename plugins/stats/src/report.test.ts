import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { CompletionApi } from "@usepico/completion/api";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  boot,
  byPurpose,
  chatted,
  completed,
  create,
  record,
  report,
  S1,
  scriptedModels,
  source,
  tempDir,
  used,
} from "../test/stats.ts";

describe("pico/stats/report", () => {
  it.effect(
    "reports by purpose every request made while pico/stats was off, with the exact counts, and the same again when asked again and after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models, stats: false },
          Effect.gen(function* () {
            yield* create();
            yield* chatted(models, used(100, 10, 1000, 7), S1, 1);
            yield* chatted(models, used(200, 20, 2000, 0), S1, 2);
            yield* completed(models, "aside", used(30, 3));
            yield* completed(models, "compaction", used(40, 4, 5, 6));
          }),
        );
        const expected = {
          rows: [
            { purpose: "aside", requests: 1, usage: used(30, 3) },
            { purpose: "chat", requests: 2, usage: used(300, 30, 3000, 7) },
            { purpose: "compaction", requests: 1, usage: used(40, 4, 5, 6) },
          ],
          failed: [],
        };
        const reports = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            const first = yield* byPurpose;
            return [first, yield* byPurpose];
          }),
        );
        expect(reports).toStrictEqual([expected, expected]);
        const restarted = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            return [yield* byPurpose, yield* report({})];
          }),
        );
        expect(restarted[0]).toStrictEqual(expected);
        expect(restarted[1]).toStrictEqual({
          rows: [{ requests: 4, usage: used(370, 37, 3005, 13) }],
          failed: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hands its sources the cost stored with each request and still reports the four counts only",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const { rows, chat, aside } = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create();
            yield* chatted(models, { ...used(100, 10, 1000, 7), cost: 0.0125 }, S1, 1);
            yield* completed(models, "aside", { ...used(30, 3), cost: 0.5 });
            return {
              rows: yield* byPurpose,
              chat: yield* Actions.call(LoopApi.actions.requests, { after: null }),
              aside: yield* Actions.call(CompletionApi.actions.requests, { after: null }),
            };
          }),
        );
        expect(chat.map(({ usage }) => usage)).toStrictEqual([
          { ...used(100, 10, 1000, 7), cost: 0.0125 },
        ]);
        expect(aside.map(({ usage }) => usage)).toStrictEqual([{ ...used(30, 3), cost: 0.5 }]);
        expect(rows).toStrictEqual({
          rows: [
            { purpose: "aside", requests: 1, usage: used(30, 3) },
            { purpose: "chat", requests: 1, usage: used(100, 10, 1000, 7) },
          ],
          failed: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the rows of two sources that give the same id, told apart by source", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const first = source("acme/first", [record("3", 1_000, 10), record("4", 1_000, 20)]);
      const second = source("acme/second", [record("4", 1_000, 30), record("5", 1_000, 40)]);
      const bySource = yield* boot(
        { dir, models, sources: [first.mount, second.mount] },
        Effect.map(report({ by: ["source"] }), ({ rows }) =>
          rows.map(({ source: name, requests, usage }) => [name, requests, usage.input]),
        ),
      );
      expect(bySource).toStrictEqual([
        ["acme/first", 2, 30],
        ["acme/second", 2, 70],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers the rows of the sources it could read and names the one it could not with its message, and reads that one on once it answers again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const good = source("acme/good", [record("1", 1_000, 1)]);
        const bad = source("acme/bad", [record("1", 1_000, 100), record("2", 1_000, 200)]);
        bad.broken.message = "the key expired";
        const answers = yield* boot(
          { dir, models, sources: [good.mount, bad.mount] },
          Effect.gen(function* () {
            const down = yield* report({ by: ["source"] });
            bad.broken.message = undefined;
            const up = yield* report({ by: ["source"] });
            return [down, up];
          }),
        );
        expect(answers[0]).toStrictEqual({
          rows: [{ source: "acme/good", requests: 1, usage: used(1, 0) }],
          failed: [{ source: "acme/bad", message: "the key expired" }],
        });
        expect(answers[1]).toStrictEqual({
          rows: [
            { source: "acme/bad", requests: 2, usage: used(300, 0) },
            { source: "acme/good", requests: 1, usage: used(1, 0) },
          ],
          failed: [],
        });
      }).pipe(Effect.scoped),
  );
});
