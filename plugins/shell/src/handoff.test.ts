import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import { Actions } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import { LoopApi } from "@pico/plugin-loop/api";
import { ShellApi } from "@pico/plugin-shell/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  create,
  fileExists,
  fileText,
  groupPids,
  hangingStart,
  lostStart,
  nextRequest,
  notices,
  reply,
  S1,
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

describe("moving a command to the background", () => {
  it.live(
    "starts its job again when the answer to the first start is lost, keeps the command running, and the job ends with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const from = yield* Clock.currentTimeMillis;
            const result = yield* Actions.call(ShellApi.actions.run, {
              command: "sleep 40; echo late",
              cwd,
              session: S1,
            });
            const millis = (yield* Clock.currentTimeMillis) - from;
            const [command] = yield* commandDirs(dir);
            const alive = yield* groupPids(command?.pgid ?? 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return { result, millis, alive, listed, entries: yield* until(S1, () => true) };
          }),
          { jobs: lostStart(1) },
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        expect(seen.result).toMatchObject({ _tag: "Running", job });
        expect(seen.millis).toBeGreaterThanOrEqual(34_000);
        expect(seen.millis).toBeLessThan(40_000);
        expect(seen.alive.length).toBeGreaterThan(0);
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: job, state: "running" },
        ]);
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            text: `job ${job} done: pico/shell "sleep 40; echo late"\nlate\n[exit code 0]\n[output: ${command?.path}/out]`,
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
            yield* polled(
              Effect.map(groupPids(command.pgid), (all) => (all.length === 0 ? true : undefined)),
            );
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
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            const from = yield* Clock.currentTimeMillis;
            yield* polled(
              Effect.map(groupPids(command.pgid), (all) => (all.length === 0 ? true : undefined)),
            );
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
            text: `job ${job} failed: pico/shell "echo begun; sleep 100"\nbegun\n[killed: interrupted]\n[output: ${seen.command.path}/out]`,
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
            const cancel = yield* Actions.call(JobsApi.actions.cancel, { job, session: S1 });
            const alive = yield* groupPids(command.pgid);
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return { command, job, cancel, alive, entries: yield* until(S1, () => true) };
          }),
          { jobs: lostStart(1) },
        );
        expect(seen.cancel.job.state).toBe("cancelled");
        expect(seen.alive).toStrictEqual([]);
        expect(yield* fileText(`${seen.command.path}/exit`)).toBe("killed cancelled\n");
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            text: `job ${seen.job} cancelled: pico/shell "echo begun; sleep 100"\nbegun\n[killed: cancelled]\n[output: ${seen.command.path}/out]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
