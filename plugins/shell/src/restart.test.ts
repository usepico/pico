import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Deferred from "effect/Deferred";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@usepico/kernel-api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { wrapper } from "@usepico/shell/unix";
import type { SessionId } from "@usepico/transcript/api";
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
    "settles, with no job, a command pico recorded 10 seconds ago or more whose wrapper never started",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const path = yield* planted(dir, cwd, "echo never", { startedAgo: 60_000 });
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
        const path = yield* planted(dir, cwd, "sleep 60", { pid: other.pid });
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

  it.live(
    "adopts a command whose wrapper had not written its pid when pico stopped once the pid is there, and its job ends with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const path = yield* planted(dir, cwd, "echo late", { startedAgo: 60_000 });
        const paused = Bun.spawn(
          ["bash", "-c", `kill -STOP $$\n${wrapper}`, "pico-shell", path, "300", "echo late"],
          { cwd, detached: true, stdio: ["ignore", "ignore", "ignore"] },
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            try {
              process.kill(-paused.pid, "SIGKILL");
            } catch {}
          }),
        );
        yield* polled(
          Effect.sync(() =>
            Bun.spawnSync(["ps", "-o", "state=", "-p", String(paused.pid)])
              .stdout.toString()
              .includes("T")
              ? true
              : undefined,
          ),
        );
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* answering(models);
            yield* Effect.sleep("3 seconds");
            const marker = yield* fileExists(`${dir}/shell/live/${P1}`);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            process.kill(paused.pid, "SIGCONT");
            yield* noticeTexts(S1);
            yield* Effect.sleep("2 seconds");
            return { marker, jobs: listed.jobs, texts: yield* noticeTexts(S1) };
          }),
        );
        expect(seen.marker).toBe(true);
        expect(seen.jobs).toStrictEqual([]);
        expect(seen.texts).toStrictEqual([
          report(P1, "done", "echo late", "late\n[exit code 0]", path),
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "settles, with no job and no report, a command its call's interrupt killed before pico stopped",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const path = yield* planted(dir, cwd, "sleep 100", {
          pid: 999_999,
          exit: "killed interrupted\n",
        });
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* answering(models);
            yield* polled(
              Effect.map(fileExists(`${dir}/shell/live/${P1}`), (there) =>
                there ? undefined : true,
              ),
            );
            yield* Effect.sleep("1 second");
            return {
              listed: yield* Actions.call(JobsApi.actions.list, { session: S1 }),
              entries: yield* until(S1, () => true),
            };
          }),
        );
        expect(seen.listed.jobs).toStrictEqual([]);
        expect(notices(seen.entries)).toStrictEqual([]);
        expect(yield* fileText(`${path}/exit`)).toBe("killed interrupted\n");
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "adopts the other commands when the live marker of one cannot be read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, create(S1, cwd));
        const fs = yield* FileSystem.FileSystem;
        yield* planted(dir, cwd, "echo unreadable", { id: P0, startedAgo: 60_000 });
        yield* fs.chmod(`${dir}/shell/live/${P0}`, 0o000);
        const path = yield* planted(dir, cwd, "echo ended", { pid: 999_999, exit: "exited 0\n" });
        const texts = yield* second(dir, models, [S1]);
        expect(texts).toStrictEqual([[report(P1, "done", "echo ended", "[exit code 0]", path)]]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    30_000,
  );
});

// pico/shell takes any process whose arguments hold a command's id as that command's wrapper, so
// the ids change each run: a wrapper leaked by an earlier run that was killed carries its own.
const thisRun = Effect.runSync(
  Effect.gen(function* () {
    let part = "";
    for (let at = 0; at < 16; at++)
      part += "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[yield* Random.nextIntBetween(0, 31)];
    return part;
  }),
);
const P0 = `01KDVDNB${thisRun}P0`;
const P1 = `01KDVDNB${thisRun}P1`;

// Writes what pico/shell leaves on disk for a command of S1 in the foreground: its live marker and
// meta.json, and, when given, the pid its wrapper records and its exit file.
const planted = (
  dir: string,
  cwd: string,
  command: string,
  options: {
    readonly id?: string;
    readonly pid?: number;
    readonly exit?: string;
    readonly startedAgo?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const id = options.id ?? P1;
    const path = `${dir}/shell/${S1}/${id}`;
    yield* fs.makeDirectory(path, { recursive: true });
    yield* fs.makeDirectory(`${dir}/shell/live`, { recursive: true });
    yield* fs.writeFileString(`${dir}/shell/live/${id}`, S1);
    const started = (yield* Clock.currentTimeMillis) - (options.startedAgo ?? 0);
    yield* fs.writeFileString(
      `${path}/meta.json`,
      `{"command":"${command}","cwd":"${cwd}","timeout":300,"session":"${S1}","started":${started}}`,
    );
    if (options.pid !== undefined) yield* fs.writeFileString(`${path}/pid`, `${options.pid}\n`);
    if (options.exit !== undefined) yield* fs.writeFileString(`${path}/exit`, options.exit);
    return path;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
