import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Kernel } from "@usepico/kernel-api";
import { ShellApi } from "@usepico/shell/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  fileExists,
  fileText,
  groupPids,
  killedAtEnd,
  nextRequest,
  polled,
  reply,
  runEnds,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  toolResults,
  until,
} from "../test/shell.ts";

const run = ShellApi.actions.run;

describe("a command that ends within 30 seconds", () => {
  it.live(
    "a command answers Done with its exit code, and its stdout and stderr in the model's text, and leaves out, exit and meta.json in its directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const results = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "echo hi; pwd >&2; exit 3" }));
            yield* reply(yield* nextRequest(models), text("ok"));
            return toolResults(yield* until(S1, runEnds(1)));
          }),
        );
        const [command] = yield* commandDirs(dir);
        expect(results).toStrictEqual([
          {
            call: "call_1",
            text: `hi\n${cwd}\n[exit code 3]`,
            failed: false,
            action: "pico/shell/run",
            output: {
              _tag: "Done",
              exit: { _tag: "Exited", code: 3 },
              output: `hi\n${cwd}\n`,
              cut: false,
            },
          },
        ]);
        expect(command?.path).toMatch(new RegExp(`/shell/${S1}/[0-7][0-9A-HJKMNP-TV-Z]{25}$`, "u"));
        expect(yield* fileText(`${command?.path}/out`)).toBe(`hi\n${cwd}\n`);
        expect(yield* fileText(`${command?.path}/exit`)).toBe("exited 3\n");
        expect(command?.command).toBe("echo hi; pwd >&2; exit 3");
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
          cut: false,
          text: "started\n[exit code 0]",
        });
        expect(seen.millis).toBeLessThan(1000);
        yield* polled(
          Effect.map(groupPids(command?.pgid ?? 0), (all) => (all.length === 0 ? true : undefined)),
        );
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
      yield* killedAtEnd(dir);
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
      yield* polled(
        Effect.map(groupPids(command?.pgid ?? 0), (all) => (all.length === 0 ? true : undefined)),
      );
      expect(yield* fileText(`${command?.path}/exit`)).toBe("timeout 2\n");
    }).pipe(Effect.scoped),
  );

  it.live(
    "a command whose wrapper alone is killed from outside ends as Lost, and the rest of its process group is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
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
            yield* polled(
              Effect.map(groupPids(command.pgid), (all) => (all.length === 0 ? true : undefined)),
            );
            return { done };
          }),
        );
        expect(seen.done).toMatchObject({ _tag: "Done", exit: { _tag: "Lost" } });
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
