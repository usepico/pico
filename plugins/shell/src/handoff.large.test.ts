import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { ShellApi } from "@usepico/shell/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  create,
  fileExists,
  fileText,
  gated,
  groupEnded,
  groupPids,
  hangingStart,
  killedAtEnd,
  lostStart,
  nextRequest,
  notices,
  polled,
  released,
  reply,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/shell.ts";

describe("moving a command to the background", () => {
  it.live(
    "starts its job again when the answer to the first start is lost, keeps the command running, and the job ends with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const before = yield* until(S1, () => true);
            const from = yield* Clock.currentTimeMillis;
            const result = yield* Actions.call(ShellApi.actions.run, {
              command: gated("late"),
              title: "  ",
              cwd,
              session: S1,
            });
            const millis = (yield* Clock.currentTimeMillis) - from;
            const [command] = yield* commandDirs(dir);
            const alive = yield* groupPids(command?.pgid ?? 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* released(cwd);
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return { before, result, millis, alive, listed, entries: yield* until(S1, () => true) };
          }),
          { jobs: lostStart(1) },
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        expect(seen.result).toMatchObject({ _tag: "Running", job });
        expect(seen.millis).toBeGreaterThanOrEqual(34_000);
        expect(seen.millis).toBeLessThan(40_000);
        expect(seen.alive.length).toBeGreaterThan(0);
        expect(
          seen.listed.jobs.map(({ id, state, title }) => ({ id, state, title })),
        ).toStrictEqual([{ id: job, state: "running", title: gated("late") }]);
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            start: seen.before.at(-1)?.seq,
            text: `"${gated("late")}" done (pico/shell, job ${job})\nlate\n[exit code 0]\n[output: ${command?.path}/out]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "interrupting the run while its job is starting kills the command's process group within a second, and makes no job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const hanging = yield* hangingStart;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "sleep 100 & sleep 100" }));
            const command = yield* polled(Effect.map(commandDirs(dir), (all) => all.at(0)));
            yield* Deferred.await(hanging.called);
            const pids = yield* groupPids(command.pgid);
            const from = yield* Clock.currentTimeMillis;
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            yield* groupEnded(command.pgid);
            const millis = (yield* Clock.currentTimeMillis) - from;
            const job = command.path.split("/").at(-1) ?? "";
            yield* polled(
              Effect.map(fileExists(`${dir}/shell/live/${job}`), (there) =>
                there ? undefined : true,
              ),
            );
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return { command, pids, millis, jobs: listed.jobs };
          }),
          { jobs: hanging.definition },
        );
        expect(seen.pids.length).toBeGreaterThanOrEqual(4);
        expect(seen.millis).toBeLessThan(1000);
        expect(seen.jobs).toStrictEqual([]);
        expect(yield* fileText(`${seen.command.path}/exit`)).toBe("killed interrupted\n");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "interrupting the run after its job started but before the answer came kills the command and ends the job failed with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "echo begun; sleep 100" }));
            const command = yield* polled(Effect.map(commandDirs(dir), (all) => all.at(0)));
            yield* polled(
              Effect.map(Actions.call(JobsApi.actions.list, { session: S1 }), ({ jobs }) =>
                jobs.length > 0 ? true : undefined,
              ),
            );
            const before = yield* until(S1, () => true);
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            const from = yield* Clock.currentTimeMillis;
            yield* groupEnded(command.pgid);
            const millis = (yield* Clock.currentTimeMillis) - from;
            yield* Effect.forkScoped(
              Effect.forever(
                Effect.flatMap(nextRequest(models), (request) => reply(request, text("ok"))),
              ),
            );
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return {
              command,
              before,
              millis,
              listed: yield* Actions.call(JobsApi.actions.list, { session: S1 }),
              entries: yield* until(S1, () => true),
            };
          }),
          { jobs: lostStart(1) },
        );
        const job = seen.command.path.split("/").at(-1) ?? "";
        expect(seen.millis).toBeLessThan(1000);
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: job, state: "failed" },
        ]);
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            start: seen.before.at(-1)?.seq,
            text: `"echo begun; sleep 100" failed (pico/shell, job ${job})\nbegun\n[killed: interrupted]\n[output: ${seen.command.path}/out]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "cancelling a job whose start was recorded but whose answer was lost kills the command and ends the job cancelled with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* Effect.forkScoped(
              Actions.call(ShellApi.actions.run, {
                command: "echo begun; sleep 100",
                cwd,
                session: S1,
              }),
            );
            const command = yield* polled(Effect.map(commandDirs(dir), (all) => all.at(0)));
            const job = yield* polled(
              Effect.map(
                Actions.call(JobsApi.actions.list, { session: S1 }),
                ({ jobs }) => jobs.at(0)?.id,
              ),
            );
            const before = yield* until(S1, () => true);
            const cancel = yield* Actions.call(JobsApi.actions.cancel, { job, session: S1 });
            yield* groupEnded(command.pgid);
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return { before, command, job, cancel, entries: yield* until(S1, () => true) };
          }),
          { jobs: lostStart(1) },
        );
        expect(seen.cancel.job.state).toBe("cancelled");
        expect(yield* fileText(`${seen.command.path}/exit`)).toBe("killed cancelled\n");
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            start: seen.before.at(-1)?.seq,
            text: `"echo begun; sleep 100" cancelled (pico/shell, job ${seen.job})\nbegun\n[killed: cancelled]\n[output: ${seen.command.path}/out]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "answers the run at once, and leaves no directory, when a delete interrupts the start of its job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const hanging = yield* hangingStart;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const running = yield* Effect.forkChild(
              Effect.flip(
                Effect.andThen(
                  Actions.call(ShellApi.actions.run, { command: "sleep 600", cwd, session: S1 }),
                  Effect.die("the run answered"),
                ),
              ),
            );
            yield* Deferred.await(hanging.called);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const from = yield* Clock.currentTimeMillis;
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            const refused = yield* Fiber.join(running);
            return {
              deleted,
              refused: refused.reason.message,
              prompt: (yield* Clock.currentTimeMillis) - from < 10_000,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
            };
          }),
          { jobs: hanging.definition },
        );
        expect(seen).toStrictEqual({
          deleted: { _tag: "Deleted" },
          refused: "the command was stopped: its session was deleted",
          prompt: true,
          directory: false,
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "stops the command, forgets it and fails the run when pico/jobs answers NoSession because the session is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const refused = yield* Effect.flip(
              Effect.andThen(
                Actions.call(ShellApi.actions.run, {
                  command: "sleep 100 & sleep 100",
                  cwd,
                  session: S1,
                }),
                Effect.die("the run answered"),
              ),
            );
            const [command] = yield* commandDirs(dir);
            yield* groupEnded(command?.pgid ?? 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return {
              refused: refused.reason.message,
              jobs: listed.jobs,
              live: yield* fileExists(`${dir}/shell/live/${command?.path.split("/").at(-1)}`),
            };
          }),
        );
        expect(seen).toStrictEqual({
          refused: "the command was stopped: its session was deleted",
          jobs: [],
          live: false,
        });
      }).pipe(Effect.scoped),
    90_000,
  );
});
