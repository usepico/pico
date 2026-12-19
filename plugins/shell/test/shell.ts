// Runs pico/shell on a real kernel with the real pico/transcript, pico/loop, pico/tools and
// pico/jobs, a pico/models double whose requests the test answers, and a test plugin that runs the
// test's script. Commands run as real processes.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable, type ScriptedModels } from "@usepico/models/testing";
import { shell } from "@usepico/shell";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, toolResults, until } from "@usepico/loop/testing";
export {
  answer,
  calls,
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

// Polls every 20 ms until check answers a value other than undefined.
export const polled = <A, E, R>(check: Effect.Effect<A | undefined, E, R>) =>
  Effect.gen(function* () {
    for (;;) {
      const value = yield* check;
      if (value !== undefined) return value;
      yield* Effect.sleep("20 millis");
    }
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

// Waits until process group pgid is empty: a process ends some time after SIGKILL is sent.
export const groupEnded = (pgid: number) =>
  polled(Effect.map(groupPids(pgid), (pids) => (pids.length === 0 ? true : undefined)));

// Kills process group pgid while a process in it has marker in its arguments, so a group id the
// system has since given to another group is left alone.
export const reaped = (pgid: number, marker: string) =>
  Effect.promise(async () => {
    const ps = Bun.spawn(["ps", "-A", "-ww", "-o", "pgid=,args="], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const lines = (await new Response(ps.stdout).text()).split("\n");
    await ps.exited;
    if (lines.some((line) => line.trim().startsWith(`${pgid} `) && line.includes(marker)))
      try {
        process.kill(-pgid, "SIGKILL");
      } catch {}
  });

export const fileText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const modified = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map(({ mtime }) => Option.getOrThrow(mtime).getTime()),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const fileExists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// A command that runs until released creates the file go in its cwd, then prints said.
export const gated = (said: string) => `until [ -e go ]; do sleep 0.1; done; echo ${said}`;

export const released = (cwd: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(`${cwd}/go`, "")).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// When the test's scope closes, kills the process group of each command pico/shell started under
// dir, so a test that fails leaves no command behind, also one it stopped with SIGSTOP.
export const killedAtEnd = (dir: string) =>
  Effect.addFinalizer(() =>
    Effect.flatMap(Effect.exit(commandDirs(dir)), (found) =>
      Effect.forEach(
        found._tag === "Success" ? found.value : [],
        ({ path, pgid }) => reaped(pgid, path.split("/").at(-1) ?? path),
        { discard: true },
      ),
    ),
  );
