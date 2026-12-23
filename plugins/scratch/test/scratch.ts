// Runs pico/scratch on a real kernel with the real pico/transcript, pico/loop, pico/tools, pico/jobs
// and pico/sessions, a pico/models double whose requests the test answers, and a test plugin that
// runs the test's script. Each plugin keeps its data under dir, so a second run on the same dir
// restarts on it.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { jobs } from "@usepico/jobs";
import { type Script, untilSleeping, withKernel } from "@usepico/kernel/testing";
import { Actions, Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable, type ScriptedModels } from "@usepico/models/testing";
import { scratch } from "@usepico/scratch";
import { sessions } from "@usepico/sessions";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

export { tempDir, warningsInto } from "@usepico/kernel/testing";
export { nextRequest, scriptedModels } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export interface Around {
  // Whether pico/scratch's lookups of the session in the transcript fail.
  readonly failing?: (session: SessionId) => boolean;
  // Runs after each read of a session's archiving, before pico/scratch gets the answer.
  readonly afterRead?: Effect.Effect<void>;
  // Runs in each model request before pico/scratch's handler.
  readonly beforeRequest?: Effect.Effect<void>;
}

const lookups: ReadonlySet<string> = new Set([
  TranscriptApi.actions.read.name,
  TranscriptApi.actions.session.name,
]);

const transcriptWith = (afterRead: Effect.Effect<void>): typeof transcript => ({
  ...transcript,
  setup: (settings) =>
    Effect.map(transcript.setup(settings), (handlers) => ({
      ...handlers,
      read: {
        run: (input, call) =>
          call.by === "pico/scratch"
            ? Effect.tap(handlers.read.run(input, call), () => afterRead)
            : handlers.read.run(input, call),
      },
    })),
});

const isLookup = Schema.is(Schema.Struct({ session: SessionId }));

export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  { failing = () => false, afterRead = Effect.void, beforeRequest = Effect.void }: Around = {},
) =>
  withKernel(
    [
      ["transcript", transcriptWith(afterRead)],
      ["models", models.definition],
      ["loop", loop],
      ["tools", tools],
      ["jobs", jobs],
      ["sessions", sessions],
      ["scratch", scratch],
    ],
    script,
    {
      dir,
      handlers: Effect.andThen(
        Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            Effect.succeed(
              value.call.by === "pico/scratch" &&
                lookups.has(value.call.action) &&
                value.decision._tag === "Continue" &&
                isLookup(value.decision.input) &&
                failing(value.decision.input.session)
                ? { call: value.call, decision: Decision.block("the disk is gone") }
                : value,
            ),
          { stage: "extend" },
        ),
        Hooks.on(LoopApi.hooks.request, (request) => Effect.as(beforeRequest, request), {
          stage: "init",
        }),
      ),
    },
  );

export const scratchOf = (dir: string, session: SessionId) => `${dir}/scratch/${session}`;

const fsDo = <A>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const put = (path: string, text = "x") =>
  fsDo((fs) =>
    Effect.andThen(
      fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true }),
      fs.writeFileString(path, text),
    ),
  );

export const readText = (path: string) => fsDo((fs) => fs.readFileString(path));

export const namesIn = (path: string) =>
  fsDo((fs) => Effect.map(fs.readDirectory(path), (names) => names.toSorted()));

export const exists = (path: string) => fsDo((fs) => fs.exists(path));

export const chmod = (path: string, mode: number) => fsDo((fs) => fs.chmod(path, mode));

export const modeOf = (path: string) =>
  fsDo((fs) => Effect.map(fs.stat(path), ({ mode }) => mode & 0o777));

export const symlink = (target: string, path: string) => fsDo((fs) => fs.symlink(target, path));

export const removeAll = (path: string) => fsDo((fs) => fs.remove(path, { recursive: true }));

export const create = (session: SessionId) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/w", model: fable });

// Creates the session and has pico/scratch make its directory, as its first model request would.
export const opened = (session: SessionId) =>
  Effect.andThen(create(session), Actions.call(LoopApi.actions.render, { session }));

export const send = (session: SessionId) =>
  Actions.call(LoopApi.actions.send, { session, id: I1, text: "hi" });

export const archive = (session: SessionId, archived = true) =>
  Actions.call(LoopApi.actions.archive, { session, archived });

export const remove = (session: SessionId) => Actions.call(LoopApi.actions.delete, { session });

const hour = Duration.hours(1);

// Waits until the sweep that runs at the current time ends.
export const swept = untilSleeping(Duration.toMillis(hour));

// Lets the time pass from one hourly sweep to the next, to the end of the last one.
export const hours = (count: number) =>
  Effect.andThen(
    swept,
    Effect.repeat(Effect.andThen(TestClock.adjust(hour), swept), { times: count - 1 }),
  );

export const days = (count: number) => hours(count * 24);

// Gives pending disk work time to finish, for a test that something does not happen.
export const macrotasks = Effect.repeat(
  Effect.promise(() => new Promise((resolve) => setImmediate(resolve))),
  { times: 50 },
);

// Fills a directory with so many files that a test acts while pico/scratch still removes them.
export const manyFiles = (path: string) =>
  Effect.forEach(
    Array.from({ length: 1500 }, (_, at) => `${path}/${at % 30}/${at}/file`),
    (file) => put(file),
    { concurrency: 32, discard: true },
  );
