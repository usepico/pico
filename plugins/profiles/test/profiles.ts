// Runs pico/profiles on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside test plugins that
// expose tools or define profiles, and a test plugin that calls the loop's and profiles' actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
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
import type { ModelRef } from "@usepico/models/api";
import { profiles } from "@usepico/profiles";
import { type Profile, ProfilesApi } from "@usepico/profiles/api";
import { tools } from "@usepico/tools";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, type Reply } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA00Y5ZJ9J6DJ1N2CK3M");
export const S3 = SessionId.make("01KDVDNA00Z8Q2M3N4P5R6S7T8");
const inputs = {
  1: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  2: InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
  3: InputId.make("01KDVDNAZQ1DMV0N6X5KFXQ4AB"),
} as const;

type Turn = keyof typeof inputs;

const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

export const NotesApi = Plugin.api("acme/notes", {
  actions: {
    read: Action.query({ description: "Read the notes.", output: Schema.String }),
    write: Action.command({ description: "Write a note.", output: Schema.String }),
  },
});

export const ShellApi = Plugin.api("acme/shell", {
  actions: {
    run: Action.command({ description: "Run a command.", output: Schema.String }),
    history: Action.query({ description: "List the commands that ran.", output: Schema.String }),
  },
});

const notesGroup: ToolGroup = {
  group: "notes",
  description: "Read and write notes.",
  tools: [
    { tool: "notes_read", action: NotesApi.actions.read.name, mode: "eager" },
    { tool: "notes_write", action: NotesApi.actions.write.name, mode: "eager" },
  ],
};

const shellGroup: ToolGroup = {
  group: "shell",
  description: "Run commands.",
  tools: [
    { tool: "shell_run", action: ShellApi.actions.run.name, mode: "eager" },
    { tool: "shell_history", action: ShellApi.actions.history.name, mode: "deferred" },
  ],
};

const exposing = (group: ToolGroup) =>
  Hooks.on(
    ToolsApi.hooks.expose,
    (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, group] }),
    { stage: "extend" },
  );

export const notesPlugin = Plugin.define(NotesApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.as(exposing(notesGroup), {
      read: { run: () => Effect.succeed("no notes") },
      write: { run: () => Effect.succeed("written") },
    }),
});

// acme/shell counts the times one of its actions runs.
export const shellPlugin = () => {
  let ran = 0;
  const definition = Plugin.define(ShellApi, {
    requires: [ToolsApi],
    setup: () =>
      Effect.as(exposing(shellGroup), {
        run: { run: () => Effect.sync(() => (ran++, "ran")) },
        history: { run: () => Effect.sync(() => (ran++, "none")) },
      }),
  });
  return { definition, ran: () => ran };
};

// acme/kit handles define with `define`, in extend.
export const kitPlugin = (
  define: (all: ReadonlyArray<Profile>) => Effect.Effect<ReadonlyArray<Profile>>,
) =>
  Plugin.define(Plugin.api("acme/kit", {}), {
    requires: [ProfilesApi],
    setup: () => Hooks.on(ProfilesApi.hooks.define, define, { stage: "extend" }),
  });

export const appending =
  (...more: ReadonlyArray<Profile>) =>
  (all: ReadonlyArray<Profile>) =>
    Effect.succeed([...all, ...more]);

type Request = typeof LoopApi.hooks.request.value.Type;

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof ProfilesApi.name>
  | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

export type Settings = Parameters<typeof profiles.setup>[0];

export const dataDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

const makeDirectories = (paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const path of paths) yield* fs.makeDirectory(path, { recursive: true });
  }).pipe(Effect.provide(BunFileSystem.layer));

// Writes an API key the way omp does, so pico/models reads it from its authFile.
const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-test-0123456789" });
    auth.close();
    return file;
  });

const UiApi = Plugin.api("test/ui", {});

interface Enabled {
  readonly definition: Definition;
  readonly name: string;
  readonly settings: unknown;
}

// Starts a kernel on dir with pico/transcript, pico/models, pico/loop, pico/tools and `more`,
// whose data dirs are named after them, and stops it once done settles.
const booted = <A>(
  dir: string,
  fetch: ReturnType<typeof fakeAnthropic>["fetch"],
  more: ReadonlyArray<Enabled>,
  done: Deferred.Deferred<A, ActionFailed>,
) =>
  Effect.gen(function* () {
    const enabled: ReadonlyArray<Enabled> = [
      { definition: transcript, name: "transcript", settings: {} },
      {
        definition: modelsPlugin({ fetch }),
        name: "models",
        settings: { authFile: yield* authFile(dir) },
      },
      { definition: loop, name: "loop", settings: {} },
      { definition: tools, name: "tools", settings: {} },
      ...more,
    ];
    yield* makeDirectories(enabled.map(({ name }) => `${dir}/${name}`));
    return yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name, settings }) => ({
              definition,
              settings,
              paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
            })),
          }),
        ),
        Deferred.await(done),
      ),
    );
  });

const keeping = (requests: Array<Request>) =>
  Hooks.on(
    LoopApi.hooks.request,
    (request) => Effect.sync(() => (requests.push(request), request)),
    {
      stage: "final",
    },
  );

export interface Configured {
  readonly definition: Definition;
  readonly settings: unknown;
}

// Starts a kernel on dir with pico/profiles set up with `settings` and `plugins`, the model
// endpoint answering `replies`, runs script as test/ui once every plugin is up, and stops the
// kernel when the script ends. Each request is kept as the last handler of the request hook sees it.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  settings: Settings,
  plugins: ReadonlyArray<Definition | Configured>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const requests: Array<Request> = [];
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, ProfilesApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* keeping(requests);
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
    const result = yield* booted(
      dir,
      fake.fetch,
      [
        { definition: profiles, name: "profiles", settings },
        ...plugins.map((plugin, at) => ({
          ...("api" in plugin ? { definition: plugin, settings: {} } : plugin),
          name: `plugin-${at}`,
        })),
        { definition: ui, name: "ui", settings: {} },
      ],
      done,
    );
    return { result, bodies: fake.bodies, requests };
  });

// Starts a kernel on dir as withKernel does but without pico/profiles, and sends session its nth
// input.
export const withoutProfiles = (
  dir: string,
  replies: ReadonlyArray<Reply>,
  plugins: ReadonlyArray<Definition>,
  session: SessionId,
  n: Turn,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const requests: Array<Request> = [];
    const done = yield* Deferred.make<ReadonlyArray<Entry>, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* keeping(requests);
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(turn(session, n)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    });
    yield* booted(
      dir,
      fake.fetch,
      [
        ...plugins.map((definition, at) => ({ definition, name: `plugin-${at}`, settings: {} })),
        { definition: ui, name: "ui", settings: {} },
      ],
      done,
    );
    return { bodies: fake.bodies, requests };
  });

export const readAll = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1000 }),
    ({ entries }) => entries,
  );

// Waits, without polling, until the session's entries satisfy done.
export const until = (session: SessionId, done: (entries: ReadonlyArray<Entry>) => boolean) =>
  Effect.scoped(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      if (done(yield* readAll(session))) return yield* readAll(session);
      yield* Stream.runHead(
        Stream.filterEffect(committed, (entry) =>
          entry.session === session ? Effect.map(readAll(session), done) : Effect.succeed(false),
        ),
      );
      return yield* readAll(session);
    }),
  );

export const runEnds = (count: number) => (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "run-end").length >= count;

// Creates the session in cwd, unless it exists, sends it its nth input and waits for the run it starts to end.
export const turn = (session: SessionId, n: Turn, text = "有什么工具", cwd = "/tmp/w") =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });
    yield* Actions.call(LoopApi.actions.send, { session, id: inputs[n], text });
    return yield* until(session, runEnds(n));
  });

export const assign = (session: SessionId, profile: string) =>
  Actions.call(ProfilesApi.actions.assign, { session, profile });

export const profileOf = (session: SessionId) => Actions.call(ProfilesApi.actions.of, { session });

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);

// Waits until some fiber sleeps until `millis` from now on the TestClock, by yielding, not sleeping.
export const untilSleeping = (millis: number) =>
  TestClock.testClockWith((clock) => {
    const deadline = clock.currentTimeMillisUnsafe() + millis;
    const check: Effect.Effect<void> = Effect.suspend(() =>
      clock.stateUnsafe().sleeps.some(([at]) => at === deadline)
        ? Effect.void
        : Effect.andThen(Effect.yieldNow, check),
    );
    return check;
  });
