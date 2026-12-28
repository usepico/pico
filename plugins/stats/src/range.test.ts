import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  boot,
  create,
  failureOf,
  record,
  report,
  S1,
  scriptedModels,
  source,
  tempDir,
  used,
} from "../test/stats.ts";

const at = (iso: string) => Date.parse(iso);

const days = (
  rows: ReadonlyArray<{
    readonly day?: string;
    readonly requests: number;
    readonly usage: { readonly input: number };
  }>,
) => rows.map(({ day, requests, usage }) => [day, requests, usage.input]);

describe("pico/stats/report", () => {
  it.effect(
    "puts 23:30 and 00:30 Vancouver time on two days in America/Vancouver and one in UTC, includes from, and leaves out a request exactly at to",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const late = at("2026-07-16T06:30:00Z");
        const early = at("2026-07-16T07:30:00Z");
        const images = source("acme/images", [
          record("1", late, 1),
          record("2", early, 2),
          record("3", early + 1, 4),
          record("4", early + 3 * 3_600_000, 8),
        ]);
        const answers = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.gen(function* () {
            const by = ["day"] as const;
            return {
              vancouver: yield* report({ by, timeZone: "America/Vancouver" }),
              utc: yield* report({ by, timeZone: "UTC" }),
              defaulted: yield* report({ by }),
              fromAtLate: yield* report({
                by,
                from: late,
                to: early,
                timeZone: "America/Vancouver",
              }),
              toAtEarly: yield* report({ from: late, to: early }),
              beforeAll: yield* report({ to: late }),
            };
          }),
        );
        expect(days(answers.vancouver.rows)).toStrictEqual([
          ["2026-07-15", 1, 1],
          ["2026-07-16", 3, 14],
        ]);
        expect(days(answers.utc.rows)).toStrictEqual([["2026-07-16", 4, 15]]);
        expect(answers.defaulted).toStrictEqual(answers.utc);
        expect(days(answers.fromAtLate.rows)).toStrictEqual([["2026-07-15", 1, 1]]);
        expect(answers.toAtEarly.rows).toStrictEqual([{ requests: 1, usage: used(1, 0) }]);
        expect(answers.beforeAll.rows).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a request that belongs to no session as null in the session and cwd groups, apart from the session that has them, and a model with and without an effort",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const session = { session: S1, cwd: "/work/one" };
        const images = source("acme/images", [
          { ...record("1", 1_000, 1), ...session },
          record("2", 1_000, 2),
          { ...record("3", 1_000, 4), model: { provider: "acme", model: "draw", effort: "high" } },
        ]);
        const answers = yield* boot(
          { dir, models, sources: [images.mount] },
          Effect.gen(function* () {
            yield* create(S1, "/work/one");
            return {
              sessions: yield* report({ by: ["session", "cwd"] }),
              models: yield* report({ by: ["model"] }),
            };
          }),
        );
        expect(answers.sessions.rows).toStrictEqual([
          { session: null, cwd: null, requests: 2, usage: used(6, 0) },
          { ...session, requests: 1, usage: used(1, 0) },
        ]);
        expect(answers.models.rows).toStrictEqual([
          { model: { provider: "acme", model: "draw" }, requests: 2, usage: used(3, 0) },
          {
            model: { provider: "acme", model: "draw", effort: "high" },
            requests: 1,
            usage: used(4, 0),
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails, naming the input, for a time zone that does not exist and for a from after to",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const failures = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            return [
              yield* failureOf(report({ by: ["day"], timeZone: "Mars/Olympus" })),
              yield* failureOf(report({ from: 10, to: 9 })),
            ];
          }),
        );
        expect(failures.map(({ reason }) => [reason._tag, reason.message])).toStrictEqual([
          ["Failed", "Mars/Olympus is not a time zone name"],
          ["Failed", "from 10 is after to 9"],
        ]);
      }).pipe(Effect.scoped),
  );
});
