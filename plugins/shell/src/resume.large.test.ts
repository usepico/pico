import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { Decision, Hooks, Kernel, KernelApi } from "@usepico/kernel-api";
import { ShellApi } from "@usepico/shell/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  fileExists,
  fileText,
  gated,
  groupEnded,
  hangingStart,
  killedAtEnd,
  nextRequest,
  notices,
  polled,
  released,
  reply,
  replyWith,
  runEnds,
  S1,
  type ScriptedModels,
  scriptedModels,
  started,
  tempDir,
  text,
  toolResults,
  until,
} from "../test/shell.ts";

const json = Schema.fromJsonString(Schema.Unknown);
const toJson = Schema.encodeSync(json);

const answering = (models: ScriptedModels) =>
  Effect.forkScoped(
    Effect.forever(
      Effect.flatMap(Queue.take(models.requests), (request) =>
        Deferred.succeed(request.answer, text("ok")),
      ),
    ),
  );

const withToolResults = (session: SessionId, count: number) =>
  until(session, (all) => toolResults(all).length >= count);

const bash = (command: string) => calls("bash", { command });
const counting = (said: string) => `echo x >> count; ${gated(said)}`;

const unrecordedText =
  "no record tells whether this command started: the session has a record of this command without a call id, or of this call with another command. Check before running it again.";

const firstLine = (path: string) => path.split("/").at(-1) ?? "";
const resumeText = (job: string, log: string) =>
  `[now job ${job}, whose report arrives as a notice when the command ends; its output goes to ${log}]`;

// Starts pico, runs the model's first reply, and stops pico once the command it starts has a
// wrapper, as a daemon killed during the call would leave it.
const stoppedDuring = (
  dir: string,
  cwd: string,
  models: ScriptedModels,
  first: Parameters<typeof reply>[1],
  options: Parameters<typeof asUi>[3] = {},
  commandsAt = 1,
) =>
  asUi(
    dir,
    models,
    Effect.gen(function* () {
      yield* started(cwd);
      yield* answer(models, first);
      yield* polled(
        Effect.map(commandDirs(dir), (all) => (all.length >= commandsAt ? all : undefined)),
      );
    }),
    options,
  );

// Starts pico again, answers every model request with a short text, runs release once the run's
// tool results are written, and answers them, the notices that came in, and the run's end.
const restarted = (
  dir: string,
  models: ScriptedModels,
  results: number,
  release: Effect.Effect<void, never, never> = Effect.void,
) =>
  asUi(
    dir,
    models,
    Effect.gen(function* () {
      yield* answering(models);
      yield* withToolResults(S1, results);
      yield* release;
      yield* until(S1, runEnds(1));
      yield* Effect.sleep("3 seconds");
      return yield* until(S1, runEnds(1));
    }),
  );

const noticeTexts = (entries: Parameters<typeof notices>[0]) =>
  notices(entries).map(({ data }) => (data as { readonly text: string }).text);

const report = (job: string, command: string, body: string, path: string) =>
  `"${command}" done (pico/shell, job ${job})\n${body}\n[output: ${path}/out]`;

const runStates = (entries: Parameters<typeof notices>[0]) =>
  entries.filter(({ kind }) => kind === "run-end").map(({ data }) => data);

describe("a bash call that lost its result in a restart", () => {
  it.live(
    "answers with the job of a command still running at the start, and the command runs once and reports once; pico stopping again during the answer changes nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        yield* stoppedDuring(
          dir,
          cwd,
          models,
          calls("bash", { command: counting("done"), timeout: 120 }),
        );
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        const hanging = yield* hangingStart;
        yield* asUi(
          dir,
          models,
          Effect.andThen(Deferred.await(hanging.called), Effect.sleep("1 second")),
          { jobs: hanging.definition },
        );
        expect(yield* fileExists(`${command?.path}/job`)).toBe(false);
        const entries = yield* restarted(dir, models, 1, released(cwd));
        const log = `${command?.path}/out`;
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/resume",
            text: resumeText(job, log),
            output: { _tag: "Running", job, output: "", log },
          },
        ]);
        expect(noticeTexts(entries)).toStrictEqual([
          report(job, counting("done"), "done\n[exit code 0]", command?.path ?? ""),
        ]);
        expect(runStates(entries)).toStrictEqual([{ _tag: "Done" }, { _tag: "Done" }]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    90_000,
  );

  it.live(
    "answers the same for a command that ended while pico was down, without its output, and the report comes once with output and exit code",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        yield* stoppedDuring(dir, cwd, models, bash(counting("done")));
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        yield* released(cwd);
        yield* polled(
          Effect.map(fileExists(`${command?.path}/exit`), (there) => (there ? true : undefined)),
        );
        const entries = yield* restarted(dir, models, 1);
        const log = `${command?.path}/out`;
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/resume",
            text: resumeText(job, log),
            output: { _tag: "Running", job, output: "", log },
          },
        ]);
        expect(noticeTexts(entries)).toStrictEqual([
          report(job, counting("done"), "done\n[exit code 0]", command?.path ?? ""),
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers Done with the output and exit code, and sends no notice, for a command that ended before the stop and that pico/shell had let go",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const fs = yield* FileSystem.FileSystem;
        yield* stoppedDuring(dir, cwd, models, bash(counting("done")));
        const [command] = yield* commandDirs(dir);
        yield* released(cwd);
        yield* polled(
          Effect.map(fileExists(`${command?.path}/exit`), (there) => (there ? true : undefined)),
        );
        yield* fs.remove(`${dir}/shell/live/${firstLine(command?.path ?? "")}`);
        const entries = yield* restarted(dir, models, 1);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/resume",
            text: "done\n[exit code 0]",
            output: {
              _tag: "Done",
              exit: { _tag: "Exited", code: 0 },
              output: "done\n",
              cut: false,
            },
          },
        ]);
        expect(notices(entries)).toStrictEqual([]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers that the command ended without recording how when its wrapper was killed from outside and pico/shell had let it go, never that it did not start",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const fs = yield* FileSystem.FileSystem;
        yield* stoppedDuring(dir, cwd, models, bash(counting("done")));
        const [command] = yield* commandDirs(dir);
        process.kill(-(command?.pgid ?? 0), "SIGKILL");
        yield* groupEnded(command?.pgid ?? 0);
        yield* fs.remove(`${dir}/shell/live/${firstLine(command?.path ?? "")}`);
        const entries = yield* restarted(dir, models, 1);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/resume",
            text: "[ended without recording how: its processes were killed from outside]",
            output: {
              _tag: "Done",
              exit: { _tag: "Lost" },
              output: "",
              cut: false,
            },
          },
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "fails with 'the command did not start' when pico stopped before the command was recorded, and the command never runs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const blocked = yield* Deferred.make<void>();
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, bash(counting("done")));
            yield* Deferred.await(blocked);
          }),
          {
            handlers: Hooks.on(
              KernelApi.hooks["action-call"],
              (value) =>
                value.call.action === ShellApi.actions.run.name
                  ? Effect.andThen(Deferred.succeed(blocked, undefined), Effect.never)
                  : Effect.succeed(value),
              { stage: "extend" },
            ),
          },
        );
        const entries = yield* restarted(dir, models, 1);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            action: "pico/shell/resume",
            text: "bash (pico/shell/resume) failed: the command did not start",
          },
        ]);
        yield* released(cwd);
        yield* Effect.sleep("1 second");
        expect(yield* commandDirs(dir)).toStrictEqual([]);
        expect(yield* fileExists(`${cwd}/count`)).toBe(false);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers a bash call that goes through tool_run as it does a direct one",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        yield* stoppedDuring(
          dir,
          cwd,
          models,
          calls("tool_run", { name: "bash", args: { command: counting("done") } }, "toolu_9"),
        );
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        const entries = yield* restarted(dir, models, 1, released(cwd));
        const log = `${command?.path}/out`;
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "toolu_9",
            failed: false,
            action: "pico/shell/resume",
            text: resumeText(job, log),
            output: { _tag: "Running", job, output: "", log },
          },
        ]);
        expect(noticeTexts(entries)).toHaveLength(1);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers the first of two bash calls of one reply as a job, and runs the second normally and once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const both = replyWith([
          ...bash(counting("one")).content,
          ...calls("bash", { command: "echo y >> second; echo two" }, "call_2").content,
        ]);
        yield* stoppedDuring(dir, cwd, models, both);
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        const entries = yield* restarted(dir, models, 2, released(cwd));
        const log = `${command?.path}/out`;
        const results = toolResults(entries);
        expect(results.map((each) => (each as { call: string }).call)).toStrictEqual([
          "call_1",
          "call_2",
        ]);
        expect(results).toMatchObject([
          { action: "pico/shell/resume", text: resumeText(job, log) },
          { action: "pico/shell/run", text: "two\n[exit code 0]" },
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
        expect(yield* fileText(`${cwd}/second`)).toBe("y\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers about the cut command when the session already has an ended command with the same call id and another text",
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
            yield* answer(models, bash("echo old"));
            yield* reply(yield* nextRequest(models), bash(counting("done")));
            yield* polled(
              Effect.map(commandDirs(dir), (all) => (all.length === 2 ? all : undefined)),
            );
          }),
        );
        const found = yield* commandDirs(dir);
        const command = found.find(({ command }) => command === counting("done"));
        const job = firstLine(command?.path ?? "");
        const entries = yield* restarted(dir, models, 2, released(cwd));
        const log = `${command?.path}/out`;
        expect(toolResults(entries)).toMatchObject([
          { call: "call_1", action: "pico/shell/run", text: "old\n[exit code 0]" },
          {
            call: "call_1",
            failed: false,
            action: "pico/shell/resume",
            text: resumeText(job, log),
          },
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "recovers a running command whose meta.json has no call id, reports once, and answers that no record tells whether it started, not that it did not",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const fs = yield* FileSystem.FileSystem;
        yield* stoppedDuring(dir, cwd, models, bash(counting("done")));
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        const { call: _call, ...meta } = yield* Schema.decodeEffect(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
        )(yield* fs.readFileString(`${command?.path}/meta.json`));
        yield* fs.writeFileString(`${command?.path}/meta.json`, toJson(meta));
        const entries = yield* restarted(dir, models, 1, released(cwd));
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            action: "pico/shell/resume",
            text: `bash (pico/shell/resume) failed: ${unrecordedText}`,
          },
        ]);
        expect(noticeTexts(entries)).toStrictEqual([
          report(job, counting("done"), "done\n[exit code 0]", command?.path ?? ""),
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "answers that no record tells whether the command started when a handler of action-call rewrote its text, and the command still runs once and reports once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const rewritten = `${counting("done")}; true`;
        yield* stoppedDuring(dir, cwd, models, bash(counting("done")), {
          handlers: Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              Effect.succeed(
                value.call.action === ShellApi.actions.run.name &&
                  value.decision._tag === "Continue" &&
                  typeof value.decision.input === "object" &&
                  value.decision.input !== null &&
                  !Array.isArray(value.decision.input)
                  ? {
                      call: value.call,
                      decision: Decision.continue(
                        Object.fromEntries([
                          ...Object.entries(value.decision.input),
                          ["command", rewritten],
                        ]),
                      ),
                    }
                  : value,
              ),
            { stage: "extend" },
          ),
        });
        const [command] = yield* commandDirs(dir);
        const job = firstLine(command?.path ?? "");
        const entries = yield* restarted(dir, models, 1, released(cwd));
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: true,
            action: "pico/shell/resume",
            text: `bash (pico/shell/resume) failed: ${unrecordedText}`,
          },
        ]);
        expect(noticeTexts(entries)).toStrictEqual([
          report(job, rewritten, "done\n[exit code 0]", command?.path ?? ""),
        ]);
        expect(yield* fileText(`${cwd}/count`)).toBe("x\n");
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  it.live(
    "does not claim the command did not start when recovery has not decided within the wait, and says to check before running it again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const fs = yield* FileSystem.FileSystem;
        const id = "01KDVDNB000000000000000001";
        const path = `${dir}/shell/${S1}/${id}`;
        yield* fs.makeDirectory(path, { recursive: true });
        yield* fs.makeDirectory(`${dir}/shell/live`, { recursive: true });
        yield* fs.writeFileString(`${dir}/shell/live/${id}`, S1);
        yield* fs.writeFileString(`${path}/pid`, "999999\n");
        yield* fs.writeFileString(
          `${path}/meta.json`,
          toJson({
            command: "echo a",
            cwd,
            timeout: 300,
            session: S1,
            start: 0,
            started: Date.now(),
            call: "call_1",
          }),
        );
        const hanging = yield* hangingStart;
        const answered = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const from = yield* Clock.currentTimeMillis;
            const failure = yield* Kernel.call(ShellApi.actions.resume.name, {
              command: "echo a",
              cwd,
              session: S1,
              call: "call_1",
            });
            return { failure, waited: (yield* Clock.currentTimeMillis) - from };
          }),
          { jobs: hanging.definition },
        );
        expect(answered.waited).toBeGreaterThanOrEqual(40_000);
        expect(answered.failure).toMatchObject({
          _tag: "Failure",
          message:
            "pico/shell could not tell in time whether this command started or how it ended. Check before running it again.",
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    120_000,
  );
});
