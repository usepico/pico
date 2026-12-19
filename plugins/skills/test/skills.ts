// Runs pico/skills on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside a test plugin that
// exposes one deferred tool, and a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, runEnds, until } from "@usepico/loop/testing";
import { modelsPlugin } from "@usepico/models";
import { authFile, fable, fakeAnthropic, said } from "@usepico/models/testing";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";

const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const inputs = [
  InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
  InputId.make("01KDVDNB0G8YQ3W2C9XKJ1M4TR"),
];

export const deferredPart = [
  "Deferred tools (tool_search finds, tool_run calls):",
  "- todo (todo_list): Tracks the user's todos.",
].join("\n");

const TodoApi = Plugin.api("acme/todo", {
  actions: { list: Action.query({ description: "List the open todos.", output: Schema.String }) },
});

// acme/todo exposes todo_list as a deferred tool, so pico/tools adds its deferred-tools part.
export const todoPlugin = Plugin.define(TodoApi, {
  setup: () =>
    Effect.andThen(
      Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              ...exposed.groups,
              {
                group: "todo",
                description: "Tracks the user's todos.",
                tools: [{ tool: "todo_list", action: TodoApi.actions.list.name, mode: "deferred" }],
              } as const,
            ],
          }),
        { stage: "extend" },
      ),
      Effect.succeed({ list: { run: () => Effect.succeed("") } }),
    ),
});

type Definition = Kernel.Enabled["definition"];

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const makeDir = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// Sets a file's access and modification times to `seconds` since the epoch.
export const stamp = (path: string, seconds: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.utimes(path, seconds, seconds);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// Writes <dir>/<folder>/SKILL.md with frontmatter lines.
export const skill = (dir: string, folder: string, ...frontmatter: ReadonlyArray<string>) =>
  writeText(`${dir}/${folder}/SKILL.md`, ["---", ...frontmatter, "---", "", "Steps."].join("\n"));

// Creates S1 in cwd, then for each step sends one input, waits for its run to end, and runs the
// step's effect.
export const runs = (cwd: string, steps: ReadonlyArray<Effect.Effect<void>>) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });
    for (const [at, step] of steps.entries()) {
      const id = inputs[at];
      if (id === undefined) return yield* Effect.die(`no input id for run ${at + 1}`);
      yield* Actions.call(LoopApi.actions.send, { session: S1, id, text: "hi" });
      yield* until(S1, runEnds(at + 1));
      yield* step;
    }
    return (yield* readAll(S1)).filter(({ kind }) => kind === "run-end").length;
  });

// The directories the kernel hands every plugin: data holds one directory per plugin.
export interface KernelPaths {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

// Starts a kernel on `paths` with pico/skills and `plugins`, runs script once every plugin is up,
// and stops the kernel when the script ends.
export const withKernel = <A>(
  { data, user, homedir }: KernelPaths,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(() => [said("好")]);
    const result = yield* boot(
      [
        ["transcript", transcript],
        [
          "models",
          modelsPlugin({ fetch: fake.fetch }),
          { authFile: yield* authFile(`${data}/agent.db`, "sk-ant-test-0123456789") },
        ],
        ["loop", loop],
        ["tools", tools],
        ["skills", skills],
        ...plugins.map((definition, at) => [`plugin-${at}`, definition] as const),
      ],
      script,
      { dir: data, user, homedir },
    );
    return { result, bodies: fake.bodies };
  });

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);
