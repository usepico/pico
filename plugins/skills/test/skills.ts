// Runs pico/skills on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside a test plugin that
// exposes one deferred tool, and a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import * as Kernel from "@usepico/kernel";
import {
  Action,
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { skills } from "@usepico/skills";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, said } from "@usepico/models/testing";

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

const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

// A temp directory, removed when the test's scope closes.
export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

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

const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-test-0123456789" });
    auth.close();
    return file;
  });

const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

const runEnds = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length;

// Waits, without polling, until the session has `count` run-end entries.
const untilRunEnds = (count: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (runEnds(yield* readAll(S1)) >= count) return;
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === S1
            ? Effect.map(readAll(S1), (entries) => runEnds(entries) >= count)
            : Effect.succeed(false),
        ),
      );
    }),
  );

// Creates S1 in cwd, then for each step sends one input, waits for its run to end, and runs the
// step's effect.
export const runs = (cwd: string, steps: ReadonlyArray<Effect.Effect<void>>) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, {
      id: S1,
      cwd,
      model: { provider: "anthropic", model: "claude-fable-5" },
    });
    for (const [at, step] of steps.entries()) {
      const id = inputs[at];
      if (id === undefined) return yield* Effect.die(`no input id for run ${at + 1}`);
      yield* Actions.call(LoopApi.actions.send, { session: S1, id, text: "hi" });
      yield* untilRunEnds(at + 1);
      yield* step;
    }
    return runEnds(yield* readAll(S1));
  });

// The directories the kernel hands every plugin: data holds one directory per plugin.
export interface KernelPaths {
  readonly data: string;
  readonly user: string;
  readonly homedir: string;
}

// Starts a kernel on `paths` with pico/skills and `plugins`, runs script as test/ui once every
// plugin is up, and stops the kernel when the script ends.
export const withKernel = <A>(
  paths: KernelPaths,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(() => [said("好")]);
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    const enabled = [
      { definition: transcript, name: "transcript" },
      { definition: modelsPlugin({ fetch: fake.fetch }), name: "models" },
      { definition: loop, name: "loop" },
      { definition: tools, name: "tools" },
      { definition: skills, name: "skills" },
      ...plugins.map((definition, at) => ({ definition, name: `plugin-${at}` })),
      { definition: ui, name: "ui" },
    ];
    const { data, user, homedir } = paths;
    const settings = { authFile: yield* authFile(data) };
    for (const { name } of enabled) yield* makeDir(`${data}/${name}`);
    const result = yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name }) => ({
              definition,
              settings: name === "models" ? settings : {},
              paths: { data: `${data}/${name}`, user, homedir },
            })),
          }),
        ),
        Deferred.await(done),
      ),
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
