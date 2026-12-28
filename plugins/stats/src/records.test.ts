import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { readRequests, readTools, StatsApi } from "@usepico/stats/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer } from "@usepico/models/testing";
import { InputId } from "@usepico/loop/api";
import {
  archived,
  boot,
  chatted,
  completed,
  fable,
  create,
  entriesOf,
  record,
  replyUsing,
  removed,
  report,
  rowsOf,
  S1,
  scriptedModels,
  source,
  tempDir,
  untilSleeping,
  transient,
  used,
  writeEntries,
} from "../test/stats.ts";

const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

const dataOf = (entry: { readonly data: unknown }) => entry.data as Record<string, unknown>;

describe("the records of a chat", () => {
  it.effect(
    "holds one session, input, run and two request rows for a run whose first request fails and whose second replies, equal to the transcript's entries",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const entries = yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create();
            yield* Actions.call(LoopApi.actions.send, {
              session: S1,
              id: I1,
              text: "SECRET-PROMPT",
            });
            yield* answer(models, transient);
            yield* untilSleeping(1000);
            yield* TestClock.adjust(1000);
            yield* answer(models, replyUsing(used(10, 2, 3, 4)));
            yield* until(S1, runEnds(1));
            yield* report({});
            return yield* entriesOf(S1);
          }),
        );
        const of = (kind: string) => entries.filter((entry) => entry.kind === kind);
        const [input] = of("input");
        const [runStart] = of("run-start");
        const [runEnd] = of("run-end");
        const [failed, replied] = of("model-result");
        expect(rowsOf(dir, "SELECT id, cwd, parent, parent_known FROM sessions")).toStrictEqual([
          { id: S1, cwd: "/work/one", parent: null, parent_known: 0 },
        ]);
        expect(rowsOf(dir, "SELECT id, session, at, sender, notice FROM inputs")).toStrictEqual([
          {
            id: String(input?.seq),
            session: S1,
            at: input?.at,
            sender: dataOf(input ?? { data: {} }).from,
            notice: 0,
          },
        ]);
        expect(
          rowsOf(dir, "SELECT id, session, started_at, ended_at, end FROM runs"),
        ).toStrictEqual([
          {
            id: String(runEnd?.seq),
            session: S1,
            started_at: runStart?.at,
            ended_at: runEnd?.at,
            end: "Done",
          },
        ]);
        expect(
          rowsOf(
            dir,
            "SELECT id, session, started_at, at, purpose, model, error, input, output, cache_read, cache_write FROM requests ORDER BY CAST(id AS INTEGER)",
          ),
        ).toStrictEqual([
          {
            id: String(failed?.seq),
            session: S1,
            started_at: dataOf(failed ?? { data: {} }).startedAt,
            at: failed?.at,
            purpose: "chat",
            model: fable.model,
            error: "Transient",
            input: null,
            output: null,
            cache_read: null,
            cache_write: null,
          },
          {
            id: String(replied?.seq),
            session: S1,
            started_at: dataOf(replied ?? { data: {} }).startedAt,
            at: replied?.at,
            purpose: "chat",
            model: fable.model,
            error: null,
            input: 10,
            output: 2,
            cache_read: 3,
            cache_write: 4,
          },
        ]);
        expect(JSON.stringify(rowsOf(dir, "SELECT * FROM requests"))).not.toContain("429");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps all kinds of a session that no read had seen when it is deleted, and no text of a prompt or an error",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create();
            yield* Actions.call(LoopApi.actions.send, {
              session: S1,
              id: I1,
              text: "SECRET-PROMPT",
            });
            yield* answer(models, transient);
            yield* untilSleeping(1000);
            yield* TestClock.adjust(1000);
            yield* answer(models, replyUsing(used(10, 2)));
            yield* until(S1, runEnds(1));
            yield* archived();
            expect(yield* removed()).toStrictEqual({ _tag: "Deleted" });
          }),
        );
        const count = (table: string) => rowsOf(dir, `SELECT count(*) AS n FROM ${table}`)[0]?.n;
        expect([
          count("sessions"),
          count("inputs"),
          count("runs"),
          count("requests"),
        ]).toStrictEqual([1, 1, 1, 2]);
        for (const name of ["stats.db", "stats.db-wal"]) {
          const file = Bun.file(`${dir}/stats/${name}`);
          const text = yield* Effect.promise(async () =>
            (await file.exists()) ? file.text() : "",
          );
          expect(text).not.toContain("SECRET-PROMPT");
          expect(text).not.toContain("429 Too Many");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a home whose sessions existed before pico/stats ran all their records, and adds no row when read again or after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models, stats: false },
          Effect.gen(function* () {
            yield* create();
            yield* chatted(models, used(10, 2));
            yield* completed(models, "aside", used(3, 1));
          }),
        );
        const counts = () =>
          ["sessions", "inputs", "runs", "requests", "tools"].map(
            (table) => rowsOf(dir, `SELECT count(*) AS n FROM ${table}`)[0]?.n,
          );
        yield* boot({ dir, models }, Effect.zip(report(), report()));
        expect(counts()).toStrictEqual([1, 1, 1, 2, 0]);
        yield* boot({ dir, models }, report());
        expect(counts()).toStrictEqual([1, 1, 1, 2, 0]);
        expect(
          rowsOf(dir, "SELECT source, purpose, error FROM requests ORDER BY purpose"),
        ).toStrictEqual([
          { source: "pico/completion", purpose: "aside", error: null },
          { source: "pico/loop", purpose: "chat", error: null },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the request of a session created while the sources are read its session row, with the session's cwd in the report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const images = source("acme/images", [{ ...record("1"), session: S1 }], 2, () =>
          Effect.asVoid(Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/work/new" })),
        );
        const answered = yield* boot(
          { dir, models, sources: [images.mount] },
          report({ by: ["session", "cwd"] }),
        );
        expect(answered.rows).toStrictEqual([
          { session: S1, cwd: "/work/new", requests: 1, usage: used(1, 0) },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads a kind that a source starts to list later from the start, though its other kinds are read to the end",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const Api = Plugin.api("acme/audit", {
          actions: { requests: readRequests, tools: readTools },
        });
        const listing = (withTools: boolean) =>
          Plugin.define(Api, {
            setup: () =>
              Effect.gen(function* () {
                yield* Hooks.on(
                  StatsApi.hooks.sources,
                  (all) =>
                    Effect.succeed([
                      ...all,
                      { kind: "request", action: Api.actions.requests.name },
                      ...(withTools
                        ? [{ kind: "tool", action: Api.actions.tools.name } as const]
                        : []),
                    ]),
                  { stage: "extend" },
                );
                const after = (id: string | null) => Number(id ?? 0);
                return {
                  requests: {
                    run: ({ after: id }) =>
                      Effect.succeed(
                        [1, 2].filter((n) => n > after(id)).map((n) => record(String(n))),
                      ),
                  },
                  tools: {
                    run: ({ after: id }) =>
                      Effect.succeed(
                        [1, 2]
                          .filter((n) => n > after(id))
                          .map((n) => ({
                            id: String(n),
                            session: S1,
                            startedAt: null,
                            at: 1_000,
                            action: null,
                            failed: false,
                          })),
                      ),
                  },
                };
              }),
          });
        yield* boot({ dir, models, sources: [["acme-audit", listing(false)]] }, report());
        expect(rowsOf(dir, "SELECT count(*) AS n FROM tools")).toStrictEqual([{ n: 0 }]);
        yield* boot({ dir, models, sources: [["acme-audit", listing(true)]] }, report());
        expect(rowsOf(dir, "SELECT id FROM tools ORDER BY id")).toStrictEqual([
          { id: "1" },
          { id: "2" },
        ]);
        expect(rowsOf(dir, "SELECT count(*) AS n FROM requests")).toStrictEqual([{ n: 2 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "holds a row for each tool call, with null for what its entry lacks and none of its text",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* boot(
          { dir, models },
          Effect.gen(function* () {
            yield* create();
            yield* TestClock.setTime(2_000);
            yield* writeEntries(S1, [
              {
                kind: "tool-result",
                data: {
                  call: "c1",
                  failed: false,
                  text: "SECRET-OUTPUT",
                  action: "acme/tool/run",
                  startedAt: 1_500,
                },
              },
              { kind: "tool-result", data: { call: "c2", failed: true, text: "lost" } },
            ]);
            yield* report();
          }),
        );
        expect(
          rowsOf(dir, "SELECT session, started_at, at, action, failed FROM tools ORDER BY id"),
        ).toStrictEqual([
          { session: S1, started_at: 1_500, at: 2_000, action: "acme/tool/run", failed: 0 },
          { session: S1, started_at: null, at: 2_000, action: null, failed: 1 },
        ]);
      }).pipe(Effect.scoped),
  );
});
