// Runs pico/shell on a real kernel with the real pico/transcript, pico/loop, pico/tools and
// pico/jobs, a pico/models double whose requests the test answers, and a test plugin that runs the
// test's script. Commands run as real processes.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  fable,
  nextRequest,
  reply,
  replyWith,
  type ScriptedModels,
  text,
} from "@usepico/models/testing";
import { shell } from "@usepico/shell";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export {
  answer,
  fable,
  nextRequest,
  reply,
  scriptedModels,
  type ScriptedModels,
  text,
} from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

export const calls = (name: string, input: Schema.Json, id = "call_1") =>
  replyWith([{ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }]);

type Definition = Kernel.Enabled["definition"];

// Starts a kernel on dir, runs script once every plugin is up, and stops the kernel when the script
// ends, as the daemon stops. Each plugin keeps its data under dir, so a second call starts again on
// it.
export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: { readonly jobs?: Definition } = {},
) =>
  withKernel(
    [
      ["transcript", transcript],
      ["models", models.definition],
      ["loop", loop],
      ["tools", tools],
      ["jobs", options.jobs ?? jobs],
      ["shell", shell],
    ],
    script,
    { dir },
  );

// pico/jobs, except that its first `failures` finish calls fail, as when it answers late.
export const failingFinish = (failures: number) => {
  let left = failures;
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        finish: {
          run: (input, call) =>
            Effect.suspend(() =>
              left-- > 0
                ? Effect.fail(ActionFailed.failed("pico/jobs is busy"))
                : handlers.finish.run(input, call),
            ),
        },
      })),
  };
  return definition;
};

// pico/jobs, except that its first `losses` start calls record the job and then fail, as when the
// answer is lost.
export const lostStart = (losses: number) => {
  let left = losses;
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        start: {
          run: (input, call) =>
            Effect.flatMap(handlers.start.run(input, call), (output) =>
              left-- > 0
                ? Effect.fail(ActionFailed.failed("the answer was lost"))
                : Effect.succeed(output),
            ),
        },
      })),
  };
  return definition;
};

// pico/jobs, except that start never answers; called says when the first start came in.
export const hangingStart = Effect.map(Deferred.make<void>(), (called) => {
  const definition: typeof jobs = {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        start: { run: () => Effect.andThen(Deferred.succeed(called, undefined), Effect.never) },
      })),
  };
  return { definition, called };
});

export const create = (session: SessionId, cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });

// Creates the session in cwd and sends it a user message, which starts a run.
export const started = (cwd: string, session: SessionId = S1, said = "跑一下") =>
  Effect.andThen(
    create(session, cwd),
    Actions.call(LoopApi.actions.send, { session, id: I1, text: said }),
  );

export const notices = (entries: ReadonlyArray<Entry>) =>
  entries.filter(
    (entry) =>
      entry.kind === "input" &&
      entry.data !== null &&
      typeof entry.data === "object" &&
      "notice" in entry.data,
  );

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

// Runs one bash tool call with input through the model in a session already created, and returns
// the tool-result entry's data and the text of the request that carried it.
export const bashCall = (
  models: ScriptedModels,
  session: SessionId,
  input: Schema.Json,
  id: InputId = I1,
) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.send, { session, id, text: "run it" });
    yield* answer(models, calls("bash", input));
    const next = yield* nextRequest(models);
    yield* reply(next, text("ok"));
    const entries = yield* until(session, (all) => toolResults(all).length > 0 && runEnds(1)(all));
    return { result: toolResults(entries).at(-1), request: next.input };
  });

const Meta = Schema.fromJsonString(Schema.Struct({ command: Schema.String }));

// Each command dir of pico/shell under dir whose wrapper has started, with its command and pid. The
// wrapper leads its process group, so its pid is the group's id.
export const commandDirs = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = `${dir}/shell`;
    const found: Array<{
      readonly path: string;
      readonly pid: number;
      readonly pgid: number;
      readonly command: string;
    }> = [];
    for (const group of yield* fs.readDirectory(root)) {
      if (group === "live") continue;
      for (const id of yield* fs.readDirectory(`${root}/${group}`)) {
        const path = `${root}/${group}/${id}`;
        if (!(yield* fs.exists(`${path}/pid`))) continue;
        const { command } = Schema.decodeUnknownSync(Meta)(
          yield* fs.readFileString(`${path}/meta.json`),
        );
        const pid = Number((yield* fs.readFileString(`${path}/pid`)).trim());
        found.push({ path, pid, pgid: pid, command });
      }
    }
    return found;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// The pids of the processes in process group pgid, from ps.
export const groupPids = (pgid: number) =>
  Effect.promise(async () => {
    const ps = Bun.spawn(["ps", "-A", "-o", "pid=,pgid="], { stdio: ["ignore", "pipe", "ignore"] });
    const lines = (await new Response(ps.stdout).text()).trim().split("\n");
    return lines
      .map((line) => line.trim().split(/\s+/u).map(Number))
      .filter(([, group]) => group === pgid)
      .map(([pid]) => pid);
  });

export const fileText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const fileExists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
