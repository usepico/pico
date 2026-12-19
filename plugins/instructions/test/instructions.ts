// Runs pico/instructions on a real kernel with the real pico/transcript, pico/models, whose requests
// a fetch double of Anthropic's endpoint answers, pico/loop, pico/tools and pico/files, beside a
// plugin with a deferred tool, and a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { files } from "@usepico/files";
import { instructions } from "@usepico/instructions";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { modelsPlugin } from "@usepico/models";
import { authFile, fable, fakeAnthropic, type Reply } from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB0QZ7A1J8M5R3T9W2XC");

const NotesApi = Plugin.api("acme/notes", {
  actions: { list: Action.query({ description: "List notes.", output: Schema.String }) },
});

const notes = Plugin.define(NotesApi, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              ...exposed.groups,
              {
                group: "notes",
                description: "Keeps notes.",
                tools: [
                  { tool: "notes_list", action: NotesApi.actions.list.name, mode: "deferred" },
                ],
              },
            ],
          }),
        { stage: "extend" },
      );
      return { list: { run: () => Effect.succeed("no notes") } };
    }),
});

const fsDo = <A>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const writeText = (path: string, text: string) =>
  fsDo((fs) =>
    Effect.andThen(
      fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true }),
      fs.writeFileString(path, text),
    ),
  );

export const makeDir = (path: string) => fsDo((fs) => fs.makeDirectory(path, { recursive: true }));

export const symlink = (target: string, path: string) => fsDo((fs) => fs.symlink(target, path));

export const realPath = (path: string) => fsDo((fs) => fs.realPath(path));

// Lays out the git directory `git init` makes at dir/.git, as far as git looks to call dir a
// repository: HEAD, objects and refs.
export const gitInit = (dir: string) =>
  Effect.andThen(
    writeText(`${dir}/.git/HEAD`, "ref: refs/heads/main\n"),
    Effect.andThen(makeDir(`${dir}/.git/objects`), makeDir(`${dir}/.git/refs/heads`)),
  );

// Sets path's mode until the scope closes, then gives it back 0o644.
export const withMode = (path: string, mode: number) =>
  Effect.acquireRelease(
    fsDo((fs) => fs.chmod(path, mode)),
    () => fsDo((fs) => fs.chmod(path, 0o644)),
  );

export interface Setup {
  // Leaves pico/instructions out of the kernel when false.
  readonly instructions?: boolean;
  // The user dir the kernel hands every plugin; dir/user, which does not exist, when left out.
  readonly user?: string;
  // The homedir the kernel hands every plugin; dir/home when left out.
  readonly homedir?: string;
}

// Starts a kernel whose data is under dir, with the model endpoint answering `replies`, runs script
// once every plugin is up, and stops the kernel when the script ends.
export const withInstructions = <A>(
  dir: string,
  { instructions: on, ...paths }: Setup,
  replies: ReadonlyArray<Reply>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const result = yield* withKernel(
      [
        ["transcript", transcript],
        [
          "models",
          modelsPlugin({ fetch: fake.fetch }),
          { authFile: yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789") },
        ],
        ["loop", loop],
        ["tools", tools],
        ["files", files],
        ["notes", notes],
        ...(on === false ? [] : [["instructions", instructions] as const]),
      ],
      script,
      { dir, ...paths },
    );
    return { result, bodies: fake.bodies };
  });

// Waits, without polling, until S1 has `count` ended runs.
export const untilRuns = (count: number) => Effect.asVoid(until(S1, runEnds(count)));

export const create = (cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });

// Sends S1 an input and waits until its run, the `run`th, ends.
export const sendAndWait = (id: InputId, text: string, run: number) =>
  Effect.andThen(Actions.call(LoopApi.actions.send, { session: S1, id, text }), untilRuns(run));

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);
