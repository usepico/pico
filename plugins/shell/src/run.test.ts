import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Kernel } from "@pico/kernel-api";
import { ShellApi } from "@pico/plugin-shell/api";
import {
  asUi,
  bashCall,
  commandDirs,
  create,
  fileExists,
  fileText,
  groupPids,
  S1,
  scriptedModels,
  tempDir,
} from "../test/shell.ts";

const run = ShellApi.actions.run;

describe("a command that ends within 30 seconds", () => {
  it.live(
    "echo hi answers Done with exit code 0 and the output in the model's text, and leaves out, exit and meta.json in its directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const { result } = yield* asUi(
          dir,
          models,
          Effect.andThen(create(S1, cwd), bashCall(models, S1, { command: "echo hi; pwd" })),
        );
        const [command] = yield* commandDirs(dir);
        expect(result).toStrictEqual({
          call: "call_1",
          text: `hi\n${cwd}\n[exit code 0]`,
          failed: false,
          action: "pico/shell/run",
          output: {
            _tag: "Done",
            exit: { _tag: "Exited", code: 0 },
            output: `hi\n${cwd}\n`,
            cut: false,
          },
        });
        expect(command?.path).toMatch(new RegExp(`/shell/${S1}/[0-7][0-9A-HJKMNP-TV-Z]{25}$`, "u"));
        expect(yield* fileText(`${command?.path}/out`)).toBe(`hi\n${cwd}\n`);
        expect(yield* fileText(`${command?.path}/exit`)).toBe("exited 0\n");
        expect(command).toMatchObject({ command: "echo hi; pwd", pgid: command?.pid });
        expect(yield* fileExists(`${dir}/shell/live/${command?.path.split("/").at(-1)}`)).toBe(
          false,
        );
      }).pipe(Effect.scoped),
  );

  it.live(
    "a command that leaves a process behind with & answers as soon as it exits, and the process is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const from = yield* Clock.currentTimeMillis;
            const done = yield* Actions.call(run, {
              command: "sleep 5 & echo started",
              cwd,
              session: S1,
            });
            return { done, millis: (yield* Clock.currentTimeMillis) - from };
          }),
        );
        const [command] = yield* commandDirs(dir);
        expect(seen.done).toMatchObject({
          _tag: "Done",
          exit: { _tag: "Exited", code: 0 },
          output: "started\n",
        });
        expect(seen.millis).toBeLessThan(1000);
        expect(yield* groupPids(command?.pgid ?? 0)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.live("a command's non-zero exit code shows in its output and in the model's text", () =>
    Effect.gen(function* () {
      const cwd = yield* tempDir;
      const models = yield* scriptedModels;
      const { result } = yield* asUi(
        yield* tempDir,
        models,
        Effect.andThen(
          create(S1, cwd),
          bashCall(models, S1, { command: "echo no such file >&2; exit 3" }),
        ),
      );
      expect(result).toStrictEqual({
        call: "call_1",
        text: "no such file\n[exit code 3]",
        failed: false,
        action: "pico/shell/run",
        output: {
          _tag: "Done",
          exit: { _tag: "Exited", code: 3 },
          output: "no such file\n",
          cut: false,
        },
      });
    }).pipe(Effect.scoped),
  );

  it.live(
    "output past 30000 characters shows its last 30000 and names the out file, which holds all of it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const done = yield* asUi(
          dir,
          yield* scriptedModels,
          Actions.call(run, { command: "seq 1 20000", cwd, session: S1 }),
        );
        const [command] = yield* commandDirs(dir);
        const all = Array.from({ length: 20000 }, (_, at) => `${at + 1}\n`).join("");
        const out = `${command?.path}/out`;
        expect(yield* fileText(out)).toBe(all);
        expect(done).toStrictEqual({
          _tag: "Done",
          exit: { _tag: "Exited", code: 0 },
          output: all.slice(-30000),
          cut: true,
          log: out,
          text: `[output cut to its last 30000 characters; all of it is in ${out}]\n${all.slice(-30000)}[exit code 0]`,
        });
      }).pipe(Effect.scoped),
  );

  it.live("a command past its timeout ends as TimedOut, and its whole process group is gone", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          const from = yield* Clock.currentTimeMillis;
          const done = yield* Actions.call(run, {
            command: "sleep 100 & sleep 100",
            cwd,
            timeout: 2,
            session: S1,
          });
          return { done, millis: (yield* Clock.currentTimeMillis) - from };
        }),
      );
      const [command] = yield* commandDirs(dir);
      expect(seen.done).toMatchObject({
        _tag: "Done",
        exit: { _tag: "TimedOut", seconds: 2 },
        text: "[timed out after 2s and killed]",
      });
      expect(seen.millis).toBeGreaterThanOrEqual(2000);
      expect(seen.millis).toBeLessThan(4000);
      expect(yield* groupPids(command?.pgid ?? 0)).toStrictEqual([]);
      expect(yield* fileText(`${command?.path}/exit`)).toBe("timeout 2\n");
    }).pipe(Effect.scoped),
  );

  it.live(
    "a command whose wrapper alone is killed from outside ends as Lost, and the rest of its process group is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const call = yield* Effect.forkScoped(
              Actions.call(run, { command: "sleep 100 & sleep 100", cwd, timeout: 100 }),
            );
            let command = (yield* commandDirs(dir)).at(0);
            while (command === undefined || (yield* groupPids(command.pgid)).length < 4) {
              yield* Effect.sleep("20 millis");
              command = (yield* commandDirs(dir)).at(0);
            }
            process.kill(command.pid, "SIGKILL");
            const done = yield* Fiber.join(call);
            return { done, command, left: yield* groupPids(command.pgid) };
          }),
        );
        expect(seen.done).toMatchObject({ _tag: "Done", exit: { _tag: "Lost" } });
        expect(seen.left).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("input", () => {
  it.live("a relative or missing cwd is invalid input naming cwd, and starts no command", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.all([
          Kernel.call(run.name, { command: "echo hi", cwd: "proj" }),
          Kernel.call(run.name, { command: "echo hi" }),
        ]),
      );
      expect(seen).toStrictEqual([
        {
          _tag: "Failure",
          code: "invalid",
          message: expect.stringMatching(
            /^invalid input for pico\/shell\/run: .*an absolute path.*\["cwd"\]/su,
          ),
        },
        {
          _tag: "Failure",
          code: "invalid",
          message: expect.stringMatching(/^invalid input for pico\/shell\/run: .*\["cwd"\]/su),
        },
      ]);
      expect(yield* fileExists(`${dir}/shell/_`)).toBe(false);
    }).pipe(Effect.scoped),
  );
});
