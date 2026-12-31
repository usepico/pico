import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions, Kernel } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { ShellApi } from "@usepico/shell/api";
import {
  asUi,
  commandDirs,
  create,
  groupEnded,
  groupKilledAtEnd,
  groupPids,
  killedAtEnd,
  polled,
  S1,
  scriptedModels,
  tempDir,
} from "../test/shell.ts";

describe("pico/shell/stop", () => {
  it.live(
    "ends a command and its job when the command's whole directory was deleted, and refuses a job it does not know",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const warnings: Array<{ readonly text: string; readonly job: unknown }> = [];
        const logger = Logger.make<unknown, void>(({ fiber, logLevel, message }) => {
          if (logLevel === "Warn")
            warnings.push({
              text: String(Array.isArray(message) ? message[0] : message),
              job: fiber.getRef(References.CurrentLogAnnotations)["job"],
            });
        });
        const seen = yield* Effect.provide(
          asUi(
            dir,
            yield* scriptedModels,
            Effect.gen(function* () {
              yield* create(S1, cwd);
              const answer = yield* Actions.call(ShellApi.actions.run, {
                command: "sleep 600 & wait",
                cwd,
                session: S1,
              });
              if (answer._tag !== "Running") throw new Error("the command ended in the foreground");
              const [command] = yield* commandDirs(dir);
              if (command === undefined) throw new Error("no command directory was found");
              const pgid = command.pgid;
              yield* groupKilledAtEnd(pgid);
              yield* polled(
                Effect.map(groupPids(pgid), (pids) => (pids.length >= 3 ? true : undefined)),
              );
              yield* Effect.orDie(fs.remove(command?.path ?? "", { recursive: true }));
              const unknown = yield* Kernel.call(ShellApi.actions.stop.name, {
                job: "01KDVDNA006WS0A7AS7VS1T4TR",
              });
              const stop = yield* Actions.call(ShellApi.actions.stop, { job: answer.job });
              yield* groupEnded(pgid);
              const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
              return {
                job: answer.job,
                unknown,
                stop,
                jobs: listed.jobs.map(({ state }) => state),
              };
            }),
          ),
          Logger.layer([logger]),
        );
        expect(seen.unknown).toMatchObject({ _tag: "Failure", code: "failed" });
        expect(seen.stop).toStrictEqual({ _tag: "Stopped" });
        expect(seen.jobs).toStrictEqual(["failed"]);
        expect(warnings).toContainEqual({
          text: "pico/shell found no record of how a command ended",
          job: seen.job,
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    90_000,
  );
});
