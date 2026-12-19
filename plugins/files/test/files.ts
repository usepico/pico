// Runs pico/files on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, with a home directory
// the test gives, and a test plugin that calls the loop's and pico/files' actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { files } from "@usepico/files";
import { FilesApi } from "@usepico/files/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, type Reply } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof FilesApi.name>
  | Scope.Scope
>;

// A temp directory for the test's files, a home directory and the kernel's data, removed when the
// test's scope closes.
export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const writeBytes = (path: string, bytes: Uint8Array) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFile(path, bytes)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const readText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map(({ mode }) => mode & 0o777),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const setMode = (path: string, mode: number) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

// Sets path's mode until the scope closes, then gives it back 0o755 so the temp directory can go.
export const withMode = (path: string, mode: number) =>
  Effect.acquireRelease(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)),
    () => Effect.orDie(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, 0o755))),
  ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const listDir = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(path, { recursive: true })).pipe(
    Effect.map((names) => names.toSorted()),
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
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

// Starts a kernel whose data is under dir/data, with dir/home as the homedir, with the model endpoint
// answering `replies`, runs script as test/ui once every plugin is up, and stops the kernel when
// the script ends.
export const withFiles = <A>(dir: string, script: Script<A>, replies: ReadonlyArray<Reply> = []) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, FilesApi],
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
      { definition: ui, name: "ui" },
    ];
    const data = `${dir}/data`;
    for (const { name } of enabled) yield* writeText(`${data}/${name}/.keep`, "");
    const settings = { authFile: yield* authFile(data) };
    const result = yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name }) => ({
              definition,
              settings: name === "models" ? settings : {},
              paths: { data: `${data}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
            })),
          }),
        );
        return yield* Deferred.await(done);
      }),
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

// Creates S1 in cwd, sends it one input, and waits until its run ends.
export const askAndWait = (text: string, cwd: string) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, {
      id: S1,
      cwd,
      model: { provider: "anthropic", model: "claude-fable-5" },
    });
    yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text });
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
        const ended = runEnds(1);
        if (ended(yield* readAll(S1))) return yield* readAll(S1);
        yield* Stream.runHead(
          Stream.filterEffect(committed, (entry) =>
            entry.session === S1 ? Effect.map(readAll(S1), ended) : Effect.succeed(false),
          ),
        );
        return yield* readAll(S1);
      }),
    );
  });

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

// The message an action call failed with; a call that succeeds fails the test.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });
