import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { AutomationToolsApi } from "@usepico/automation-tools/api";
import {
  create,
  executionOver,
  executions,
  hold,
  idIn,
  pico,
  release,
  S1,
  settled,
  tempDir,
  testing,
  use,
} from "../test/pico.ts";

const check = "acme/ci/check";
const start = { automation: check, payload: { repo: "pico" } };

const rows = (dir: string, file: string, statement: string) =>
  Effect.sync(() => {
    const database = new Database(`${dir}/${file}`, { readonly: true });
    try {
      return database.query(statement).all();
    } finally {
      database.close();
    }
  });
const jobRows = (dir: string) =>
  rows(dir, "jobs/jobs.db", `SELECT id FROM jobs WHERE session = '${S1}'`);

const deleteSession = Effect.andThen(
  Actions.call(LoopApi.actions.archive, { session: S1, archived: true }),
  Actions.call(LoopApi.actions.delete, { session: S1 }),
);

describe("an automation for a session that is gone", () => {
  it.effect(
    "is not started for a session that does not exist: the call fails, no start is kept and no job is recorded",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            const failure = yield* Effect.match(
              Actions.call(AutomationToolsApi.actions.start, { ...start, session: S1 }),
              { onFailure: ({ message }) => message, onSuccess: () => "started" },
            );
            yield* settled(dir);
            yield* executionOver(dir);
            return {
              failure,
              jobs: yield* jobRows(dir),
              running: (yield* executions).filter(({ status }) => status === "running"),
            };
          }),
        );
        expect(seen).toStrictEqual({
          failure: `session ${S1} does not exist or is being deleted, so the execution has no session to report to; it was interrupted unless it had already ended`,
          jobs: [],
          running: [],
        });
      }).pipe(Effect.scoped),
  );

  for (const restart of [false, true])
    it.effect(
      `keeps no start and no job after its session is deleted while it runs${restart ? " and pico restarts before it ends" : ""}`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          yield* hold(dir);
          const deleted = yield* pico(
            dir,
            Effect.gen(function* () {
              yield* create();
              const { text } = yield* use("automation_start", start);
              yield* testing(dir, "pico");
              const answer = yield* deleteSession;
              if (restart) return { answer, id: idIn(text), jobs: yield* jobRows(dir) };
              yield* release(dir);
              yield* settled(dir);
              return { answer, id: idIn(text), jobs: yield* jobRows(dir) };
            }),
          );
          if (restart) {
            yield* release(dir);
            yield* pico(dir, settled(dir));
          }
          expect(deleted.answer).toStrictEqual({ _tag: "Deleted" });
          expect(deleted.jobs).toStrictEqual([]);
          expect(yield* jobRows(dir)).toStrictEqual([]);
          expect(
            yield* rows(dir, "automation-tools/automation-tools.db", "SELECT id FROM starts"),
          ).toStrictEqual([]);
        }).pipe(Effect.scoped),
    );
});
