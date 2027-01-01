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
import { ShellApi } from "@usepico/shell/api";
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
  gated,
  hangingStart,
  groupEnded,
  groupPids,
  I2,
  killedAtEnd,
  nextRequest,
  notices,
  polled,
  released,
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
  `"${command}" ${state} (pico/shell, job ${id})\n${body}\n[output: ${path}/out]`;

// Runs a command that outlives its turn, deletes its whole directory, and ends the daemon.
const deletedCommand = (dir: string, models: ScriptedModels) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* tempDir;
    return yield* asUi(
      dir,
      models,
      Effect.gen(function* () {
        yield* started(cwd);
        yield* answer(
          models,
          calls("bash", { command: "sleep 600 & wait", title: "Wait for the server" }),
        );
        yield* reply(yield* nextRequest(models), text("ok"));
        yield* until(S1, runEnds(1));
        const [command] = yield* commandDirs(dir);
        if (command === undefined) throw new Error("no command directory was found");
        yield* polled(
          Effect.map(groupPids(command.pgid), (pids) => (pids.length >= 3 ? true : undefined)),
        );
        yield* Effect.orDie(fs.remove(command.path, { recursive: true }));
        return { job: JobId.make(command.path.split("/").at(-1) ?? ""), pgid: command.pgid };
      }),
    );
  });

describe("a daemon restart", () => {
  it.live(
    "keeps a command in the foreground and one in the background running, and each ends with one report after the next start, also when pico/jobs fails a finish",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(
              models,
              calls("bash", { command: gated("bg"), title: "Wait for the server" }),
            );
            yield* reply(yield* nextRequest(models), text("ok"));
            yield* until(S1, runEnds(1));
            yield* create(S2, cwd);
            yield* Actions.call(LoopApi.actions.send, { session: S2, id: I2, text: "run it" });
            yield* answer(
              models,
              calls("bash", { command: gated("fg"), title: "Check the build" }),
            );
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 2 ? all : undefined)),
            );
          }),
        );
        const commands = yield* commandDirs(dir);
        const alive = yield* Effect.forEach(commands, ({ pgid }) => groupPids(pgid));
        const [background, foreground] = [
          commands.find(({ command }) => command === gated("bg")),
          commands.find(({ command }) => command === gated("fg")),
        ];
        // The next start leaves no trace of finding a command still running, so the commands keep
        // running for 2 s after it writes the foreground one's job file, right before that check.
        yield* Effect.forkScoped(
          polled(
            fileExists(`${foreground?.path}/job`).pipe(Effect.map((is) => is || undefined)),
          ).pipe(Effect.andThen(Effect.sleep("2 seconds")), Effect.andThen(released(cwd))),
        );
        const texts = yield* second(dir, models, [S1, S2], { jobs: failingFinish(1) });
        expect(alive.map((pids) => pids.length > 0)).toStrictEqual([true, true]);
        expect(texts).toStrictEqual([
          [
            report(
              background?.path.split("/").at(-1) ?? "",
              "done",
              "Wait for the server",
              "bg\n[exit code 0]",
              background?.path ?? "",
            ),
          ],
          [
            report(
              foreground?.path.split("/").at(-1) ?? "",
              "done",
              "Check the build",
              "fg\n[exit code 0]",
              foreground?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    90_000,
  );

  it.live(
    "starts the job on the next start when pico stopped while the scan was starting it, and the report arrives once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: gated("adopted") }));
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 1 ? true : undefined)),
            );
          }),
        );
        const hanging = yield* hangingStart;
        yield* asUi(dir, models, Deferred.await(hanging.called), { jobs: hanging.definition });
        const [command] = yield* commandDirs(dir);
        yield* released(cwd);
        const texts = yield* second(dir, models, [S1]);
        expect(texts).toStrictEqual([
          [
            report(
              command?.path.split("/").at(-1) ?? "",
              "done",
              gated("adopted"),
              "adopted\n[exit code 0]",
              command?.path ?? "",
            ),
          ],
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "settles each command the last daemon left by what its directory shows, and skips one whose live marker cannot be read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const fs = yield* FileSystem.FileSystem;
        yield* asUi(dir, models, create(S1, cwd));
        const other = Bun.spawn(["sleep", "60"], { stdio: ["ignore", "ignore", "ignore"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => other.kill("SIGKILL")));
        yield* planted(dir, cwd, "echo unreadable", { id: P(0), startedAgo: 60_000 });
        yield* fs.chmod(`${dir}/shell/live/${P(0)}`, 0o000);
        const [ended, killed, reused, interrupted, never] = yield* Effect.all([
          planted(dir, cwd, "echo ended", { id: P(1), pid: 999_999, exit: "exited 0\n" }),
          planted(dir, cwd, "echo killed", { id: P(2), pid: 999_999 }),
          planted(dir, cwd, "echo reused", { id: P(3), pid: other.pid }),
          planted(dir, cwd, "echo interrupted", {
            id: P(4),
            pid: 999_999,
            exit: "killed interrupted\n",
          }),
          planted(dir, cwd, "echo never", { id: P(5), startedAgo: 60_000 }),
        ]);
        yield* fs.writeFileString(`${killed}/out`, "begun\n");
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* answering(models);
            yield* until(S1, (all) => notices(all).length >= 3);
            yield* polled(
              Effect.map(
                Effect.forEach([1, 2, 3, 4, 5], (n) => fileExists(`${dir}/shell/live/${P(n)}`)),
                (there) => (there.includes(true) ? undefined : true),
              ),
            );
            yield* Effect.sleep("2 seconds");
            return {
              texts: yield* noticeTexts(S1),
              listed: yield* Actions.call(JobsApi.actions.list, { session: S1 }),
            };
          }),
        );
        const lost = "[ended without recording how: its processes were killed from outside]";
        expect(seen.texts.toSorted()).toStrictEqual([
          report(P(1), "done", "echo ended", "[exit code 0]", ended),
          report(P(2), "failed", "echo killed", `begun\n${lost}`, killed),
          report(P(3), "failed", "echo reused", lost, reused),
        ]);
        expect(
          seen.listed.jobs
            .map(({ id, state }) => ({ id, state }))
            .toSorted((a, b) => a.id.localeCompare(b.id)),
        ).toStrictEqual([
          { id: P(1), state: "done" },
          { id: P(2), state: "failed" },
          { id: P(3), state: "failed" },
        ]);
        expect(other.signalCode).toBe(null);
        expect(yield* fileText(`${interrupted}/exit`)).toBe("killed interrupted\n");
        expect(yield* fileExists(`${never}/exit`)).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    30_000,
  );

  it.live(
    "cancelling an adopted job whose wrapper does not answer kills its group, records the cancel, and ends the job cancelled with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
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
                  ? Effect.undefined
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
          {
            argv0: `pico-shell-${P(1)}`,
            cwd,
            detached: true,
            stdio: ["ignore", "ignore", "ignore"],
          },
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
            const marker = yield* fileExists(`${dir}/shell/live/${P(1)}`);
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
          report(P(1), "done", "echo late", "late\n[exit code 0]", path),
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "stops a running command whose directory was deleted before the restart, and ends its job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const first = yield* deletedCommand(dir, models);
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* Effect.sleep("2 seconds");
            const stop = yield* Actions.call(ShellApi.actions.stop, { job: first.job });
            yield* groupEnded(first.pgid);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return { stop, jobs: listed.jobs.map(({ state }) => state) };
          }),
        );
        expect(seen).toStrictEqual({ stop: { _tag: "Stopped" }, jobs: ["failed"] });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    90_000,
  );

  it.live(
    "ends the job of a command whose directory was deleted and whose process ended before the restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const first = yield* deletedCommand(dir, models);
        process.kill(-first.pgid, "SIGKILL");
        yield* groupEnded(first.pgid);
        const states = Effect.map(Actions.call(JobsApi.actions.list, { session: S1 }), (listed) =>
          listed.jobs.map(({ state }) => state),
        );
        const seen = yield* asUi(
          dir,
          models,
          polled(
            Effect.map(states, (jobs) =>
              jobs.some((state) => state === "running") ? undefined : jobs,
            ),
          ),
        );
        expect(seen).toStrictEqual(["failed"]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    90_000,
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
const P = (n: number) => `01KDVDNB${thisRun}P${n}`;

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
    const id = options.id ?? P(1);
    const path = `${dir}/shell/${S1}/${id}`;
    yield* fs.makeDirectory(path, { recursive: true });
    yield* fs.makeDirectory(`${dir}/shell/live`, { recursive: true });
    yield* fs.writeFileString(`${dir}/shell/live/${id}`, S1);
    const started = (yield* Clock.currentTimeMillis) - (options.startedAgo ?? 0);
    yield* fs.writeFileString(
      `${path}/meta.json`,
      `{"command":"${command}","cwd":"${cwd}","timeout":300,"session":"${S1}","start":0,"started":${started}}`,
    );
    if (options.pid !== undefined) yield* fs.writeFileString(`${path}/pid`, `${options.pid}\n`);
    if (options.exit !== undefined) yield* fs.writeFileString(`${path}/exit`, options.exit);
    return path;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
