import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Kernel } from "@pico/kernel-api";
import { JobId, JobsApi } from "@pico/plugin-jobs/api";
import { ShellApi } from "@pico/plugin-shell/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  create,
  fileText,
  groupPids,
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

describe("cancel", () => {
  it.live(
    "cancelling a command's job kills its process group, ends the job as cancelled, and sends one report",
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
            yield* answer(models, calls("bash", { command: "echo begun; sleep 100 & sleep 100" }));
            const running = yield* nextRequest(models);
            const [command] = yield* commandDirs(dir);
            const job = command?.path.split("/").at(-1) ?? "";
            const before = yield* groupPids(command?.pgid ?? 0);
            yield* reply(running, calls("cancel", { job }, "call_2"));
            const after = yield* nextRequest(models);
            const left = yield* groupPids(command?.pgid ?? 0);
            yield* reply(after, text("好"));
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* Effect.sleep("2 seconds");
            const entries = yield* until(S1, (all) => notices(all).length > 0);
            return { command, job, before, left, listed, entries };
          }),
        );
        const log = `${seen.command?.path}/out`;
        expect(seen.before.length).toBeGreaterThanOrEqual(4);
        expect(seen.left).toStrictEqual([]);
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: seen.job, state: "cancelled" },
        ]);
        expect(yield* fileText(`${seen.command?.path}/exit`)).toBe("killed cancelled\n");
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            text: `job ${seen.job} cancelled: pico/shell "echo begun; sleep 100 & sleep 100"\nbegun\n[killed: cancelled]\n[output: ${log}]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live("stop refuses a command that runs in the foreground, and leaves it running", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const call = yield* Effect.forkScoped(
            Actions.call(ShellApi.actions.run, { command: "sleep 3", cwd, session: S1 }),
          );
          let command = (yield* commandDirs(dir)).at(0);
          while (command === undefined) {
            yield* Effect.sleep("20 millis");
            command = (yield* commandDirs(dir)).at(0);
          }
          const job = JobId.make(command.path.split("/").at(-1) ?? "");
          const stop = yield* Kernel.call(ShellApi.actions.stop.name, { job });
          const alive = yield* groupPids(command.pgid);
          return { stop, alive, done: yield* Fiber.join(call) };
        }),
      );
      expect(seen.stop).toMatchObject({ _tag: "Failure", code: "failed" });
      expect(seen.alive.length).toBeGreaterThan(0);
      expect(seen.done).toMatchObject({ _tag: "Done", exit: { _tag: "Exited", code: 0 } });
    }).pipe(Effect.scoped),
  );
});
