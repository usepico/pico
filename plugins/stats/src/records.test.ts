import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer, calls } from "@usepico/models/testing";
import { InputId } from "@usepico/loop/api";
import {
  archived,
  audit,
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
  jsonOf,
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

const NoteApi = Plugin.api("acme/note", {
  actions: {
    add: Action.define({
      description: "Add a note with this text.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ id: Schema.Int, echo: Schema.String }),
    }),
  },
});

const notes = Plugin.define(NoteApi, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (registered) =>
          Effect.succeed([
            ...registered,
            {
              group: "note",
              description: "Keeps notes.",
              tools: [
                { tool: "note_add", action: NoteApi.actions.add.name, mode: "eager" as const },
              ],
            },
          ]),
        { stage: "extend" },
      );
      return { add: { run: ({ text }) => Effect.succeed({ id: 1, echo: `SECRET-OUT-${text}` }) } };
    }),
});

const dataOf = (entry: { readonly data: unknown }) => entry.data as Record<string, unknown>;

describe("the records of a chat", () => {
  it.effect(
    "holds one session, input, run, three request rows and one tool row for a run whose first request fails, whose second calls a tool and whose third replies, equal to the transcript's entries, and none of the text of the tool",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const entries = yield* boot(
          {
            dir,
            models,
            sources: [
              ["tools", tools],
              ["acme-note", notes],
            ],
          },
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
            yield* answer(models, {
              ...calls("note_add", { text: "SECRET-IN" }),
              usage: used(5, 1, 0, 0),
            });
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
        const [failed, called, replied] = of("model-result");
        const [toolResult] = of("tool-result");
        expect(of("input")).toHaveLength(1);
        expect(of("model-result")).toHaveLength(3);
        expect(of("tool-result")).toHaveLength(1);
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
            id: String(called?.seq),
            session: S1,
            started_at: dataOf(called ?? { data: {} }).startedAt,
            at: called?.at,
            purpose: "chat",
            model: fable.model,
            error: null,
            input: 5,
            output: 1,
            cache_read: 0,
            cache_write: 0,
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
        expect(
          rowsOf(dir, "SELECT id, session, started_at, at, action, failed FROM tools"),
        ).toStrictEqual([
          {
            id: String(toolResult?.seq),
            session: S1,
            started_at: dataOf(toolResult ?? { data: {} }).startedAt,
            at: toolResult?.at,
            action: "acme/note/add",
            failed: 0,
          },
        ]);
        const everything = jsonOf(
          ["sessions", "inputs", "runs", "requests", "tools"].flatMap((table) =>
            rowsOf(dir, `SELECT * FROM ${table}`),
          ),
        );
        for (const secret of ["429", "SECRET-IN", "SECRET-OUT", "SECRET-PROMPT"])
          expect(everything).not.toContain(secret);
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
        yield* boot({ dir, models, sources: [["acme-audit", audit(false)]] }, report());
        expect(rowsOf(dir, "SELECT count(*) AS n FROM tools")).toStrictEqual([{ n: 0 }]);
        yield* boot({ dir, models, sources: [["acme-audit", audit(true)]] }, report());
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
