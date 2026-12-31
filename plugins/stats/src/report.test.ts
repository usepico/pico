import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer } from "@usepico/models/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { SessionsApi } from "@usepico/sessions/api";
import {
  boot,
  byPurpose,
  chatted,
  completed,
  costing,
  create,
  record,
  replyUsing,
  report,
  S1,
  S2,
  scriptedModels,
  source,
  sessionsMounts,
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
    "answers the cost of one session from the requests recorded under its id, those of a reply rewound since and of a compaction included, and none of its child session's or of another session's",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const answers = yield* boot(
          { dir, models, sources: [["rewind", rewind], ...sessionsMounts] },
          Effect.gen(function* () {
            yield* create(S1, dir);
            yield* create(S2, dir);
            yield* chatted(models, costing(used(100), 0.5), S1, 1);
            const second = yield* chatted(models, costing(used(100), 1), S1, 2);
            yield* completed(models, "compaction", costing(used(100), 0.34), S1);
            yield* chatted(models, costing(used(100), 5), S2, 1);
            const before = yield* report({ session: S1, by: [] });
            const rewound = yield* Actions.call(RewindApi.actions.to, {
              session: S1,
              input: second,
            });
            const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
              prompt: "help",
              cwd: dir,
              session: S1,
            });
            if (spawned._tag !== "Spawned") return yield* Effect.die(spawned);
            yield* answer(models, replyUsing(costing(used(100), 2)));
            yield* until(spawned.session, runEnds(1));
            return {
              before,
              rewound,
              child: spawned.session,
              one: yield* report({ session: S1, by: [] }),
              byPurpose: yield* report({ session: S1, by: ["purpose"] }),
              bySession: yield* report({ by: ["session"] }),
              all: yield* report({}),
              none: yield* report({ session: S1, from: 1_000, to: 1_000 }),
            };
          }),
        );
        expect(answers.rewound._tag).toBe("Rewound");
        expect(answers.before.rows[0]?.requests).toBe(3);
        expect(answers.before.rows[0]?.usage.cost).toBeCloseTo(1.84, 10);
        expect(answers.one).toStrictEqual(answers.before);
        expect(
          answers.byPurpose.rows.map(({ purpose, requests }) => [purpose, requests]),
        ).toStrictEqual([
          ["chat", 2],
          ["compaction", 1],
        ]);
        const costs = new Map(
          answers.bySession.rows.map(({ session, usage }) => [session, usage.cost]),
        );
        expect(costs.get(S1)).toBeCloseTo(1.84, 10);
        expect(costs.get(answers.child)).toBeCloseTo(2, 10);
        expect(costs.get(S2)).toBeCloseTo(5, 10);
        expect(answers.all.rows[0]?.requests).toBe(5);
        expect(answers.all.rows[0]?.usage.cost).toBeCloseTo(8.84, 10);
        expect(answers.none.rows).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves cost out of a row when one of its requests has none, and does not mistake 0 for none",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const rows = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* chatted(models, costing(used(10), 0.5), S1, 1);
            yield* chatted(models, used(10), S1, 2);
            yield* chatted(models, costing(used(10), 0), S2, 1);
            return (yield* report({ by: ["session"] })).rows;
          }),
        );
        expect(rows).toStrictEqual([
          { session: S1, requests: 2, usage: used(20, 10) },
          { session: S2, requests: 1, usage: costing(used(10), 0) },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives each day and each source its own cost, and none to one that holds a request without, also when its requests lie in different 15-minute slots",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const day = Date.UTC(2025, 0, 10);
        const minutes = (n: number) => day + n * 60_000;
        const next = Date.UTC(2025, 0, 11);
        const costed = source("acme/costed", [
          record("1", minutes(1), 1, 0.25),
          record("2", minutes(20), 1, 0.5),
          record("3", next, 1, 1),
        ]);
        const partly = source("acme/partly", [
          record("1", minutes(1), 1, 0.25),
          record("2", minutes(20), 1),
          record("3", next, 1, 1),
        ]);
        const answer = yield* boot(
          { dir, models, sources: [costed.mount, partly.mount] },
          Effect.gen(function* () {
            return {
              byDay: yield* report({ by: ["day", "source"] }),
              total: yield* report({ by: ["source"] }),
            };
          }),
        );
        expect(
          answer.byDay.rows.map(({ day: d, source: name, requests, usage }) => [
            d,
            name,
            requests,
            usage.cost,
          ]),
        ).toStrictEqual([
          ["2025-01-10", "acme/costed", 2, 0.75],
          ["2025-01-10", "acme/partly", 2, undefined],
          ["2025-01-11", "acme/costed", 1, 1],
          ["2025-01-11", "acme/partly", 1, 1],
        ]);
        expect(answer.total.rows.map(({ usage }) => usage.cost)).toStrictEqual([1.75, undefined]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives each model its own cost, and none to the model that holds a request without",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const images = source("acme/images", [
          record("1", 1_000, 1, 0.25, "draw"),
          record("2", 1_000, 1, 0.5, "draw"),
          record("3", 1_000, 1, 1, "paint"),
          record("4", 1_000, 1, undefined, "paint"),
        ]);
        const rows = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.map(report({ by: ["model"] }), ({ rows: all }) =>
            all.map(({ model, requests, usage }) => [model?.model, requests, usage.cost]),
          ),
        );
        expect(rows).toStrictEqual([
          ["draw", 2, 0.75],
          ["paint", 2, undefined],
        ]);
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
