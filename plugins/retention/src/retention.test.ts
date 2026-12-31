import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { AutomationApi } from "@usepico/automation/api";
import { Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import {
  archived,
  day,
  ended,
  executionIds,
  idAt,
  newYear,
  pico,
  putScratch,
  S1,
  S2,
  S3,
  S4,
  scratchDirectories,
  session,
  sessionKept,
  sql,
  start,
  tempDir,
} from "../test/pico.ts";

const scratchAutomation = "pico/retention/scratch";
const executionsAutomation = "pico/retention/executions";

// An execution that ended at the time: a run of the scratch cleanup with nothing to delete.
const endedAt = (id: string) =>
  start(id, scratchAutomation, { days: 3 }).pipe(Effect.andThen(ended(id)));

const archivedAt = (
  dir: string,
  at: number,
  ids: ReadonlyArray<typeof S1>,
  undo: ReadonlyArray<typeof S1> = [],
) =>
  pico(
    dir,
    Effect.gen(function* () {
      for (const id of ids) {
        yield* session(id);
        yield* putScratch(dir, id);
        yield* archived(id);
      }
      for (const id of undo) yield* archived(id, false);
    }),
    { at },
  );

describe("pico/retention by default", () => {
  it.effect(
    "deletes no execution and no scratch directory on its own, with both crons off, whatever the age, and starts with the saved retentionDays of an older home",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const old = idAt(newYear - 100 * day, 1);
        yield* pico(dir, endedAt(old), { at: newYear - 100 * day });
        yield* archivedAt(dir, newYear - 4 * day, [S1]);
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* Effect.sleep("3 minutes");
            const registered = yield* Actions.call(AutomationApi.actions.automations, {});
            return {
              crons: registered
                .filter(({ name }) => name.startsWith("pico/retention/"))
                .map(({ name, crons, cronsOn }) => ({ name, crons, cronsOn })),
              executions: yield* executionIds(dir),
              directories: yield* scratchDirectories(dir),
            };
          }),
          { settings: { "pico/automation/retentionDays": 1 } },
        );
        expect(seen).toStrictEqual({
          crons: [
            { name: executionsAutomation, crons: ["0 4 * * *"], cronsOn: false },
            { name: scratchAutomation, crons: ["0 4 * * *"], cronsOn: false },
          ],
          executions: [old],
          directories: [S1],
        });
      }).pipe(Effect.scoped),
    60_000,
  );
});

describe("pico/retention/executions", () => {
  it.effect(
    "deletes the executions that ended more days ago than the payload says, and answers how many",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [older, newer, now] = [
          idAt(newYear - 92 * day, 1),
          idAt(newYear - 89 * day, 2),
          idAt(newYear, 3),
        ] as const;
        yield* pico(dir, endedAt(older), { at: newYear - 92 * day });
        yield* pico(dir, endedAt(newer), { at: newYear - 89 * day });
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* start(now, executionsAutomation, { days: 90 });
            return yield* ended(now);
          }),
        );
        expect(seen).toMatchObject({ status: "succeeded", result: { deleted: 1 } });
        expect(yield* executionIds(dir)).toStrictEqual([newer, now].toSorted());
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "fails when it could not delete, and the next run deletes what is left",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [older, first, second] = [
          idAt(newYear - 92 * day, 1),
          idAt(newYear, 2),
          idAt(newYear + 1000, 3),
        ] as const;
        yield* pico(dir, endedAt(older), { at: newYear - 92 * day });
        yield* sql(
          dir,
          "CREATE TRIGGER full BEFORE DELETE ON cluster_messages BEGIN SELECT RAISE(ABORT, 'disk full'); END",
        );
        const failed = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* start(first, executionsAutomation, { days: 90 });
            return yield* ended(first);
          }),
        );
        yield* sql(dir, "DROP TRIGGER full");
        const retried = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* start(second, executionsAutomation, { days: 90 });
            return yield* ended(second);
          }),
          { at: newYear + 60_000 },
        );
        expect([failed.status, retried]).toMatchObject(["failed", { result: { deleted: 1 } }]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "does not end as failed when pico stops within 15 seconds of a call that failed, and the next start finishes it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [older, first] = [idAt(newYear - 92 * day, 1), idAt(newYear, 2)] as const;
        yield* pico(dir, endedAt(older), { at: newYear - 92 * day });
        const cut = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* start(first, executionsAutomation, { days: 90 });
            yield* Effect.sleep("5 seconds");
            return yield* Actions.call(AutomationApi.actions.get, { execution: first });
          }),
          {
            refuses: (action, by) =>
              by === "pico/retention" &&
              action.startsWith("pico/automation/") &&
              action !== "pico/automation/start" &&
              action !== "pico/automation/get",
          },
        );
        const restarted = yield* pico(dir, ended(first), { at: newYear + 3 * 60_000 });
        expect([cut?.status, restarted]).toMatchObject([
          "running",
          { status: "succeeded", result: { deleted: 1 } },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );
});

describe("pico/retention/scratch", () => {
  it.effect(
    "deletes the scratch directory of a session archived for the days of the payload, and nothing else",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* archivedAt(dir, newYear - 4 * day, [S1, S3]);
        yield* archivedAt(dir, newYear - 3 * day, [], [S3]);
        yield* archivedAt(dir, newYear - 2 * day, [S2]);
        yield* pico(dir, Effect.andThen(session(S4), putScratch(dir, S4)), { at: newYear - day });
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            const id = idAt(newYear, 1);
            yield* start(id, scratchAutomation, { days: 3 });
            const outcome = yield* ended(id);
            const sessions = yield* Effect.forEach([S1, S2, S3, S4], (each) => sessionKept(each));
            return { outcome, sessions: sessions.map((found) => found?.id) };
          }),
        );
        expect(seen).toMatchObject({
          outcome: { status: "succeeded", result: { deleted: 1 } },
          sessions: [S1, S2, S3, S4],
        });
        expect(yield* scratchDirectories(dir)).toStrictEqual([S2, S3, S4]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "logs the directories it could not delete, and its result stays { deleted }",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* archivedAt(dir, newYear - 4 * day, [S1]);
        yield* BunFileSystemDo((fs) => fs.chmod(`${dir}/scratch`, 0o500));
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            const id = idAt(newYear, 1);
            yield* start(id, scratchAutomation, { days: 3 });
            const outcome = yield* ended(id);
            yield* Effect.sleep("2 seconds");
            const { lines } = yield* Actions.call(AutomationApi.actions.log, { execution: id });
            return { outcome, lines: lines.map(({ text }) => text) };
          }),
        );
        yield* BunFileSystemDo((fs) => fs.chmod(`${dir}/scratch`, 0o700));
        expect(seen.outcome).toMatchObject({ status: "succeeded", result: { deleted: 0 } });
        expect(seen.lines.filter((line) => line.includes("could not be deleted"))).toHaveLength(1);
      }).pipe(Effect.scoped),
    60_000,
  );
});

const BunFileSystemDo = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.orDie(Effect.provide(Effect.flatMap(FileSystem.FileSystem, use), BunFileSystem.layer));

describe.each([
  ["pico/retention/executions", "pico/retention/executionsCron"],
  ["pico/retention/scratch", "pico/retention/scratchCron"],
])("%s", (automationName) => {
  it.effect(
    "refuses a payload whose days are not a whole number above 0, and deletes nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const old = idAt(newYear - 100 * day, 1);
        yield* pico(dir, endedAt(old), { at: newYear - 100 * day });
        yield* archivedAt(dir, newYear - 4 * day, [S1]);
        const answers = yield* pico(
          dir,
          Effect.forEach([0, -1, 1.5], (days, n) =>
            Effect.map(start(idAt(newYear, n + 2), automationName, { days }), ({ _tag }) => _tag),
          ),
        );
        expect(answers).toStrictEqual(["InvalidPayload", "InvalidPayload", "InvalidPayload"]);
        expect(yield* executionIds(dir)).toStrictEqual([old]);
        expect(yield* scratchDirectories(dir)).toStrictEqual([S1]);
      }).pipe(Effect.scoped),
    60_000,
  );
});

// 03:59 in the machine's time zone, the minute before the crons of pico/retention are due.
const before4 = DateTime.toEpochMillis(
  DateTime.makeZonedUnsafe(
    { year: 2026, month: 1, day: 10, hour: 3, minute: 59 },
    { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, adjustForTimeZone: true },
  ),
);

// Three executions that ended 92, 90.5 and 89.5 days before 04:00, and four sessions archived 6, 4, 3.5 and
// 2.5 days before it, each with a scratch directory.
const aged = (dir: string) =>
  Effect.gen(function* () {
    const executions = [92, 90.5, 89.5].map((days, n) => ({
      days,
      id: idAt(before4 - days * day, n + 1),
    }));
    for (const { days, id } of executions)
      yield* pico(dir, endedAt(id), { at: before4 - days * day });
    const sessions = [
      [S1, 6],
      [S2, 4],
      [S3, 3.5],
      [S4, 2.5],
    ] as const;
    for (const [id, days] of sessions) yield* archivedAt(dir, before4 - days * day, [id]);
    return executions.map(({ id }) => id);
  });

const turnedOn = (...names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    for (const automation of names)
      yield* Actions.call(AutomationApi.actions["set-crons"], { automation, on: true });
    yield* Effect.sleep("3 minutes");
    const ran = yield* Actions.call(AutomationApi.actions.list, {});
    return ran
      .filter(({ id }) => id.includes("@"))
      .map(({ automation }) => automation)
      .toSorted();
  });

describe("the crons of pico/retention", () => {
  it.effect(
    "run the scratch cleanup alone when only its switch is on, with the days from the settings",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const ids = yield* aged(dir);
        const ran = yield* pico(dir, turnedOn(scratchAutomation), {
          at: before4,
          settings: { "pico/retention/scratchDays": 5 },
        });
        expect(ran).toStrictEqual([scratchAutomation]);
        expect(yield* scratchDirectories(dir)).toStrictEqual([S2, S3, S4]);
        expect(yield* executionIds(dir)).toStrictEqual(
          [...ids, `${scratchAutomation}@${new Date(before4 + 60_000).toISOString()}`].toSorted(),
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "run both cleanups with the defaults of 90 days and 3 days",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [, , kept] = yield* aged(dir);
        const ran = yield* pico(dir, turnedOn(scratchAutomation, executionsAutomation), {
          at: before4,
        });
        expect(ran).toStrictEqual([executionsAutomation, scratchAutomation]);
        expect(yield* scratchDirectories(dir)).toStrictEqual([S4]);
        expect((yield* executionIds(dir)).filter((id) => id === kept)).toStrictEqual([kept]);
        expect(yield* executionIds(dir)).toHaveLength(3);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "run both cleanups with the days of the settings",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [, middle, last] = yield* aged(dir);
        const ran = yield* pico(dir, turnedOn(scratchAutomation, executionsAutomation), {
          at: before4,
          settings: { "pico/retention/executionsDays": 91, "pico/retention/scratchDays": 5 },
        });
        expect(ran).toStrictEqual([executionsAutomation, scratchAutomation]);
        expect(yield* scratchDirectories(dir)).toStrictEqual([S2, S3, S4]);
        expect(
          (yield* executionIds(dir)).filter((id) => id === middle || id === last),
        ).toStrictEqual([middle, last]);
        expect(yield* executionIds(dir)).toHaveLength(4);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "refuse a cron that does not parse or never comes due when it is saved, and follow a new one without a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const save = (value: string) =>
          Actions.call(SettingsApi.actions.save, {
            set: { "pico/retention/scratchCron": value },
            reset: [],
          });
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            const nonsense = yield* save("nonsense");
            const never = yield* save("0 0 31 2 *");
            const saved = yield* save("0 5 * * *");
            yield* Effect.sleep("2 minutes");
            const registered = yield* Actions.call(AutomationApi.actions.automations, {});
            return {
              nonsense: nonsense._tag === "Refused" ? nonsense.problems[0]?.message : nonsense._tag,
              never: never._tag === "Refused" ? never.problems[0]?.message : never._tag,
              saved: saved._tag,
              crons: registered.find(({ name }) => name === scratchAutomation)?.crons,
            };
          }),
        );
        expect(seen).toStrictEqual({
          nonsense: `"nonsense" is not a cron expression. Write five fields, such as "0 4 * * *" for 04:00 every day.`,
          never: `"0 0 31 2 *" never comes due.`,
          saved: "Saved",
          crons: ["0 5 * * *"],
        });
      }).pipe(Effect.scoped),
    120_000,
  );
});
