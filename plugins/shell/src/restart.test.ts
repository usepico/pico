import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Deferred from "effect/Deferred";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@pico/kernel-api";
import { JobId, JobsApi } from "@pico/plugin-jobs/api";
import { LoopApi } from "@pico/plugin-loop/api";
import type { SessionId } from "@pico/plugin-transcript/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  create,
  failingFinish,
  fileExists,
  fileText,
  hangingStart,
  groupPids,
  I2,
  nextRequest,
  notices,
  reply,
  runEnds,
  S1,
  S2,
  type ScriptedModels,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/shell.ts";

const polled = <A, E, R>(check: Effect.Effect<A | undefined, E, R>) =>
  Effect.gen(function* () {
    for (;;) {
      const value = yield* check;
      if (value !== undefined) return value;
      yield* Effect.sleep("20 millis");
    }
  });

// Answers every model request with a short text, for the runs that notices start.
const answering = (models: ScriptedModels) =>
  Effect.forkScoped(
    Effect.forever(
      Effect.flatMap(Queue.take(models.requests), (request) =>
        Deferred.succeed(request.answer, text("ok")),
      ),
    ),
  );

const noticeTexts = (session: SessionId) =>
  Effect.map(
    until(session, (all) => notices(all).length > 0),
    (entries) => notices(entries).map(({ data }) => (data as { readonly text: string }).text),
  );

const second = (
  dir: string,
  models: ScriptedModels,
  sessions: ReadonlyArray<SessionId>,
  options: Parameters<typeof asUi>[3] = {},
) =>
  asUi(
    dir,
    models,
    Effect.gen(function* () {
      yield* answering(models);
      for (const session of sessions) yield* noticeTexts(session);
      yield* Effect.sleep("2 seconds");
      return yield* Effect.forEach(sessions, noticeTexts);
    }),
    options,
  );

const report = (id: string, state: string, command: string, body: string, path: string) =>
  `job ${id} ${state}: pico/shell "${command}"\n${body}\n[output: ${path}/out]`;

describe("a daemon restart", () => {
  it.live(
    "keeps a command in the foreground and one in the background running, and each ends with one report after the next start",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "sleep 40; echo bg" }));
            yield* reply(yield* nextRequest(models), text("ok"));
            yield* until(S1, runEnds(1));
            yield* create(S2, cwd);
            yield* Actions.call(LoopApi.actions.send, { session: S2, id: I2, text: "run it" });
            yield* answer(models, calls("bash", { command: "sleep 6; echo fg" }));
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 2 ? all : undefined)),
            );
          }),
        );
        const commands = yield* commandDirs(dir);
        const alive = yield* Effect.forEach(commands, ({ pgid }) => groupPids(pgid));
        const texts = yield* second(dir, models, [S1, S2]);
        const [background, foreground] = [
          commands.find(({ command }) => command.startsWith("sleep 40")),
          commands.find(({ command }) => command.startsWith("sleep 6")),
        ];
        expect(alive.map((pids) => pids.length > 0)).toStrictEqual([true, true]);
        expect(texts).toStrictEqual([
          [
            report(
              background?.path.split("/").at(-1) ?? "",
              "done",
              "sleep 40; echo bg",
              "bg\n[exit code 0]",
              background?.path ?? "",
            ),
          ],
          [
            report(
              foreground?.path.split("/").at(-1) ?? "",
              "done",
              "sleep 6; echo fg",
              "fg\n[exit code 0]",
              foreground?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    90_000,
  );

  it.live(
    "finishes as failed, once, the job of a command whose processes were killed while pico was stopped",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "echo begun; sleep 100" }));
            yield* polled(
              Effect.flatMap(commandDirs(dir), (all) =>
                all.length === 0
                  ? Effect.succeed(undefined)
                  : Effect.map(groupPids(all[0]?.pgid ?? 0), (pids) =>
                      pids.length >= 3 ? true : undefined,
                    ),
              ),
            );
          }),
        );
        const [command] = yield* commandDirs(dir);
        process.kill(-(command?.pgid ?? 0), "SIGKILL");
        yield* polled(
          Effect.map(groupPids(command?.pgid ?? 0), (pids) =>
            pids.length === 0 ? true : undefined,
          ),
        );
        const texts = yield* second(dir, models, [S1]);
        expect(texts).toStrictEqual([
          [
            report(
              command?.path.split("/").at(-1) ?? "",
              "failed",
              "echo begun; sleep 100",
              "begun\n[ended without recording how: its processes were killed from outside]",
              command?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "tries a job's finish again when pico/jobs fails it, and the report arrives once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "sleep 2; echo late" }));
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 1 ? true : undefined)),
            );
          }),
        );
        const [command] = yield* commandDirs(dir);
        const texts = yield* second(dir, models, [S1], { jobs: failingFinish(1) });
        expect(texts).toStrictEqual([
          [
            report(
              command?.path.split("/").at(-1) ?? "",
              "done",
              "sleep 2; echo late",
              "late\n[exit code 0]",
              command?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "starts the job on the next start when pico stopped while the scan was starting it, and the report arrives once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "sleep 3; echo adopted" }));
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 1 ? true : undefined)),
            );
          }),
        );
        const hanging = yield* hangingStart;
        yield* asUi(dir, models, Deferred.await(hanging.called), { jobs: hanging.definition });
        const [command] = yield* commandDirs(dir);
        const texts = yield* second(dir, models, [S1]);
        expect(texts).toStrictEqual([
          [
            report(
              command?.path.split("/").at(-1) ?? "",
              "done",
              "sleep 3; echo adopted",
              "adopted\n[exit code 0]",
              command?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "settles, with no job, a command pico recorded but whose wrapper never started",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const path = yield* planted(dir, cwd, "echo never");
        const listed = yield* asUi(
          dir,
          models,
          Effect.andThen(
            polled(
              Effect.map(fileExists(`${dir}/shell/live/${P1}`), (there) =>
                there ? undefined : true,
              ),
            ),
            Actions.call(JobsApi.actions.list, { session: S1 }),
          ),
        );
        expect(listed.jobs).toStrictEqual([]);
        expect(yield* fileExists(`${path}/exit`)).toBe(false);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "finishes as failed, once, the job of a command whose pid now names another process, and leaves that process alone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const other = Bun.spawn(["sleep", "60"], { stdio: ["ignore", "ignore", "ignore"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => other.kill("SIGKILL")));
        const path = yield* planted(dir, cwd, "sleep 60", other.pid);
        const texts = yield* second(dir, models, [S1]);
        expect(texts).toStrictEqual([
          [
            `job ${P1} failed: pico/shell "sleep 60"\n[ended without recording how: its processes were killed from outside]\n[output: ${path}/out]`,
          ],
        ]);
        expect(other.exitCode).toBe(null);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "cancelling an adopted job whose wrapper does not answer kills its group, records the cancel, and ends the job cancelled with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "echo begun; sleep 100" }));
            yield* polled(
              Effect.flatMap(commandDirs(dir), (all) =>
                all.length === 0
                  ? Effect.succeed(undefined)
                  : Effect.map(groupPids(all[0]?.pgid ?? 0), (pids) =>
                      pids.length >= 3 ? true : undefined,
                    ),
              ),
            );
          }),
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        process.kill(command?.pid ?? 0, "SIGSTOP");
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* answering(models);
            yield* polled(
              Effect.map(Actions.call(JobsApi.actions.list, { session: S1 }), ({ jobs }) =>
                jobs.length > 0 ? true : undefined,
              ),
            );
            yield* Actions.call(JobsApi.actions.cancel, { job: JobId.make(job), session: S1 });
            const texts = yield* noticeTexts(S1);
            yield* Effect.sleep("2 seconds");
            return {
              texts: yield* noticeTexts(S1),
              first: texts,
              listed: yield* Actions.call(JobsApi.actions.list, { session: S1 }),
              left: yield* groupPids(command?.pgid ?? 0),
            };
          }),
        );
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: job, state: "cancelled" },
        ]);
        expect(seen.left).toStrictEqual([]);
        expect(yield* fileText(`${command?.path}/exit`)).toBe("killed cancelled\n");
        expect(seen.texts).toStrictEqual([
          report(
            job,
            "cancelled",
            "echo begun; sleep 100",
            "begun\n[killed: cancelled]",
            command?.path ?? "",
          ),
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

const P1 = "01KDVDNB0000000000000000P1";

// Writes what pico/shell leaves on disk for a command of S1 in the foreground: its live marker and
// meta.json, and, when pid is given, the pid its wrapper records.
const planted = (dir: string, cwd: string, command: string, pid?: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = `${dir}/shell/${S1}/${P1}`;
    yield* fs.makeDirectory(path, { recursive: true });
    yield* fs.makeDirectory(`${dir}/shell/live`, { recursive: true });
    yield* fs.writeFileString(`${dir}/shell/live/${P1}`, S1);
    const started = yield* Clock.currentTimeMillis;
    yield* fs.writeFileString(
      `${path}/meta.json`,
      `{"command":"${command}","cwd":"${cwd}","timeout":300,"session":"${S1}","started":${started}}`,
    );
    if (pid !== undefined) yield* fs.writeFileString(`${path}/pid`, `${pid}\n`);
    return path;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
