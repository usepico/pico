import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { Actions, Kernel } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { ShellApi } from "@usepico/shell/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  fileExists,
  fileText,
  groupEnded,
  groupPids,
  killedAtEnd,
  modified,
  nextRequest,
  notices,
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

describe("the bash tool", () => {
  it.live(
    "a command still running after 30 seconds returns Running with its job, which jobs lists; when it ends, the session gets one notice with its output and exit code, and a pending wait wakes",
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
            const first = yield* answer(models, calls("bash", { command: "sleep 35; echo done" }));
            const called = yield* until(S1, (all) =>
              all.some(({ kind }) => kind === "model-result"),
            );
            const from = yield* Clock.currentTimeMillis;
            const second = yield* nextRequest(models);
            const millis = (yield* Clock.currentTimeMillis) - from;
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* reply(second, calls("wait", {}, "call_2"));
            const third = yield* nextRequest(models);
            const woke = yield* Clock.currentTimeMillis;
            yield* reply(third, text("好"));
            yield* until(S1, runEnds(1));
            yield* Effect.sleep("2 seconds");
            return { first, called, millis, woke, listed, entries: yield* until(S1, runEnds(1)) };
          }),
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        const log = `${command?.path}/out`;
        const ended = yield* modified(`${command?.path}/exit`);
        const bash = seen.first.input.tools?.find(({ name }) => name === "bash");
        expect(Object.keys(bash?.input.properties ?? {})).toStrictEqual([
          "command",
          "title",
          "timeout",
        ]);
        expect(bash?.input.required).toStrictEqual(["command"]);
        expect(bash?.input.properties).toMatchObject({
          title: { description: expect.stringContaining("says what the command does") },
        });
        expect(seen.millis).toBeGreaterThanOrEqual(29_000);
        expect(seen.millis).toBeLessThan(32_000);
        expect(seen.woke - ended).toBeGreaterThanOrEqual(0);
        expect(seen.woke - ended).toBeLessThan(3_000);
        expect(
          seen.listed.jobs.map(({ id, state, title }) => ({ id, state, title })),
        ).toStrictEqual([{ id: job, state: "running", title: "sleep 35; echo done" }]);
        expect(toolResults(seen.entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/run",
            text: `[still running after 30s: now job ${job}, whose report arrives as a notice when it ends; its output goes to ${log}]`,
            output: { _tag: "Running", job, output: "", log },
          },
          {
            call: "call_2",
            failed: false,
            action: "pico/jobs/wait",
            text: "New input came in; it follows this result.",
            output: { woke: "input" },
          },
        ]);
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            start: seen.called.at(-1)?.seq,
            text: `"sleep 35; echo done" done (pico/shell, job ${job})\ndone\n[exit code 0]\n[output: ${log}]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a command with a title becomes a job with that title, in the jobs tool's text and in the notice",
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
            yield* answer(
              models,
              calls("bash", { command: "sleep 35; echo up", title: "Wait for the server" }),
            );
            yield* reply(yield* nextRequest(models), calls("jobs", {}, "call_2"));
            yield* reply(yield* nextRequest(models), calls("wait", {}, "call_3"));
            yield* reply(yield* nextRequest(models), text("好"));
            yield* until(S1, runEnds(1));
            yield* Effect.sleep("2 seconds");
            return yield* until(S1, runEnds(1));
          }),
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        expect(toolResults(seen)).toContainEqual(
          expect.objectContaining({
            call: "call_2",
            text: expect.stringContaining(
              `${job}  running  pico/shell "Wait for the server"  running for `,
            ),
          }),
        );
        expect(
          notices(seen).map(({ data }) => (data as { readonly text: string }).text),
        ).toStrictEqual([
          `"Wait for the server" done (pico/shell, job ${job})\nup\n[exit code 0]\n[output: ${command?.path}/out]`,
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "interrupting the run while a command runs in the foreground kills its process group within a second, and makes no job; stop refuses the command before that, and leaves it running",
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
            yield* answer(models, calls("bash", { command: "sleep 100 & sleep 100" }));
            const command = yield* polled(Effect.map(commandDirs(dir), (all) => all.at(0)));
            yield* polled(
              Effect.map(groupPids(command.pgid), (all) => (all.length >= 4 ? all : undefined)),
            );
            const stop = yield* Kernel.call(ShellApi.actions.stop.name, {
              job: command.path.split("/").at(-1) ?? "",
            });
            const pids = yield* groupPids(command.pgid);
            const from = yield* Clock.currentTimeMillis;
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            yield* groupEnded(command.pgid);
            const millis = (yield* Clock.currentTimeMillis) - from;
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return { command, stop, pids, millis, jobs: listed.jobs };
          }),
        );
        expect(seen.stop).toMatchObject({ _tag: "Failure", code: "failed" });
        expect(seen.pids.length).toBeGreaterThanOrEqual(4);
        expect(seen.millis).toBeLessThan(1000);
        expect(seen.jobs).toStrictEqual([]);
        expect(yield* fileText(`${seen.command.path}/exit`)).toBe("killed interrupted\n");
        expect(yield* fileExists(`${dir}/shell/live/${seen.command.path.split("/").at(-1)}`)).toBe(
          false,
        );
      }).pipe(Effect.scoped),
  );
});
