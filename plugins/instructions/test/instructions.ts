// Runs pico/instructions on a real kernel with the real pico/transcript, pico/models, whose requests
// a fetch double of Anthropic's endpoint answers, pico/loop, pico/tools and pico/files, beside a
// plugin with a deferred tool, and a test plugin that calls the loop's actions.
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
  type ActionFailed,
  Action,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { files } from "@usepico/files";
import { instructions } from "@usepico/instructions";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, type Reply } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB0QZ7A1J8M5R3T9W2XC");

const UiApi = Plugin.api("test/ui", {});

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

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name> | Scope.Scope
>;

// A temp directory removed when the test's scope closes.
export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer));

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

// Writes an API key the way omp does, so pico/models reads it from its authFile.
const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-test-0123456789" });
    auth.close();
    return file;
  });

export interface Setup {
  // Leaves pico/instructions out of the kernel when false.
  readonly instructions?: boolean;
  // The user dir the kernel hands every plugin; dir/user, which does not exist, when left out.
  readonly user?: string;
  // The homedir the kernel hands every plugin; dir/home when left out.
  readonly homedir?: string;
}

// Starts a kernel whose data is under dir/data, with the model endpoint answering `replies`, runs
// script as test/ui once every plugin is up, and stops the kernel when the script ends.
export const withInstructions = <A>(
  dir: string,
  setup: Setup,
  replies: ReadonlyArray<Reply>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const paths = { user: setup.user ?? `${dir}/user`, homedir: setup.homedir ?? `${dir}/home` };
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
      { definition: files, name: "files" },
      { definition: notes, name: "notes" },
      ...(setup.instructions === false ? [] : [{ definition: instructions, name: "instructions" }]),
      { definition: ui, name: "ui" },
    ];
    const data = `${dir}/data`;
    for (const { name } of enabled) yield* makeDir(`${data}/${name}`);
    const settings = { authFile: yield* authFile(data) };
    const result = yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name }) => ({
              definition,
              settings: name === "models" ? settings : {},
              paths: { ...paths, data: `${data}/${name}` },
            })),
          }),
        ),
        Deferred.await(done),
      ),
    );
    return { result, bodies: fake.bodies };
  });

const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

const runEnds = (count: number) => (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length >= count;

// Waits, without polling, until S1 has `count` ended runs.
export const untilRuns = (count: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      const ended = runEnds(count);
      if (ended(yield* readAll(S1))) return;
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === S1 ? Effect.map(readAll(S1), ended) : Effect.succeed(false),
        ),
      );
    }),
  );

export const create = (cwd: string) =>
  Actions.call(LoopApi.actions.create, {
    id: S1,
    cwd,
    model: { provider: "anthropic", model: "claude-fable-5" },
  });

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
