// Runs pico/tools on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, and pico/loop, beside test plugins whose actions
// the tools run, and a test plugin that calls the loop's actions.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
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
  ActionFailed,
  Action,
  Actions,
  type HandlerOptions,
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
import { tools } from "@usepico/tools";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { fakeAnthropic, type Reply } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo with this title.",
      input: Schema.Struct({ title: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.query({ description: "List the open todos.", output: Schema.String }),
    archive: Action.command({ description: "Archive finished todos.", output: Schema.String }),
  },
});

export const todoGroup: ToolGroup = {
  group: "todo",
  description: "Tracks the user's todos.",
  tools: [
    { tool: "todo_add", action: TodoApi.actions.add.name, mode: "eager" },
    { tool: "todo_list", action: TodoApi.actions.list.name, mode: "deferred" },
    { tool: "todo_archive", action: TodoApi.actions.archive.name, mode: "deferred" },
  ],
};

// acme/todo keeps its todos in memory and exposes the groups it is given, its expose handler
// placed by `place`.
export const todoPlugin = (
  groups: ReadonlyArray<ToolGroup> = [todoGroup],
  place: HandlerOptions = { stage: "extend" },
) => {
  const titles: Array<string> = [];
  const definition = Plugin.define(TodoApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.expose,
          (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ...groups] }),
          place,
        );
        return {
          add: { run: ({ title }) => Effect.sync(() => ({ id: titles.push(title) })) },
          list: {
            run: () =>
              Effect.sync(() => titles.map((title, at) => `${at + 1}. ${title}`).join("\n")),
          },
          archive: { run: () => Effect.succeed("archived 0") },
        };
      }),
  });
  return { definition, titles };
};

export const MailApi = Plugin.api("acme/mail", {
  actions: {
    list: Action.query({ description: "List mail threads.", output: Schema.String }),
    archive: Action.command({
      description: "Archive mail threads older than a date.",
      input: Schema.Struct({ before: Schema.String }),
      output: Schema.String,
    }),
    send: Action.command({
      description: "Send a mail.",
      input: Schema.Struct({ to: Schema.String, text: Schema.String }),
      output: Schema.String,
    }),
  },
});

export const mailGroup: ToolGroup = {
  group: "mail",
  description: "Reads and sends the user's mail.",
  tools: [
    { tool: "mail_list", action: MailApi.actions.list.name, mode: "deferred" },
    { tool: "mail_archive", action: MailApi.actions.archive.name, mode: "deferred" },
    { tool: "mail_send", action: MailApi.actions.send.name, mode: "deferred" },
  ],
};

export const mailPlugin = (groups: ReadonlyArray<ToolGroup> = [mailGroup]) =>
  Plugin.define(MailApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.expose,
          (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ...groups] }),
          { stage: "extend" },
        );
        return {
          list: { run: () => Effect.succeed("no threads") },
          archive: { run: ({ before }) => Effect.succeed(`archived before ${before}`) },
          send: { run: ({ to }) => Effect.succeed(`sent to ${to}`) },
        };
      }),
  });

export const KitApi = Plugin.api("acme/kit", {
  actions: {
    hang: Action.command({
      description: "Wait until stopped.",
      timeout: Duration.seconds(5),
      output: Schema.String,
    }),
    slow: Action.command({
      description: "Finish after 20 seconds.",
      timeout: Duration.minutes(1),
      output: Schema.String,
    }),
    count: Action.command({
      description: "Count the words in a text.",
      input: Schema.Struct({ text: Schema.String, words: Schema.optionalKey(Schema.Int) }),
      output: Schema.Int,
    }),
    watch: Action.query({ description: "Each change.", stream: true, output: Schema.String }),
  },
});

// acme/kit exposes the groups it is given; hang signals when it starts and when it is stopped.
export const kitPlugin = (groups: ReadonlyArray<ToolGroup>) =>
  Effect.gen(function* () {
    const hanging = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    let hangs = 0;
    const definition = Plugin.define(KitApi, {
      setup: () =>
        Effect.gen(function* () {
          yield* Hooks.on(
            ToolsApi.hooks.expose,
            (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ...groups] }),
            { stage: "extend" },
          );
          return {
            hang: {
              run: () =>
                Effect.andThen(
                  Effect.sync(() => hangs++),
                  Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never),
                ).pipe(Effect.onInterrupt(() => Deferred.succeed(stopped, undefined))),
            },
            slow: { run: () => Effect.as(Effect.sleep(Duration.seconds(20)), "done") },
            count: { run: ({ text }) => Effect.succeed(text.split(" ").length) },
            watch: { run: () => Effect.succeed(Stream.empty) },
          };
        }),
    });
    return { definition, hanging, stopped, hangs: () => hangs };
  });

const Where = {
  cwd: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(Schema.String),
};

export const EchoApi = Plugin.api("acme/echo", {
  actions: {
    echo: Action.command({
      description: "Echo a path and where it was asked from.",
      input: Schema.Struct({ path: Schema.String, ...Where }),
      output: Schema.Struct({ path: Schema.String, ...Where, text: Schema.String }),
    }),
    bare: Action.command({
      description: "Echo a path.",
      input: Schema.Struct({ path: Schema.String }),
      output: Schema.Struct({ path: Schema.String }),
    }),
    nothing: Action.command({ description: "Answer nothing.", output: Schema.Null }),
    count: Action.command({
      description: "Answer a number as text.",
      output: Schema.Struct({ text: Schema.Finite }),
    }),
    hi: Action.command({ description: "Say hi.", output: Schema.String }),
    fail: Action.command({ description: "Fail.", output: Schema.String }),
  },
});

export const echoPlugin = (groups: ReadonlyArray<ToolGroup>) => {
  const inputs: Array<unknown> = [];
  const definition = Plugin.define(EchoApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.expose,
          (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ...groups] }),
          { stage: "extend" },
        );
        return {
          echo: {
            run: (input) =>
              Effect.sync(() => {
                inputs.push(input);
                return { ...input, text: `echoed ${input.path}` };
              }),
          },
          bare: {
            run: (input) =>
              Effect.sync(() => {
                inputs.push(input);
                return { path: input.path };
              }),
          },
          nothing: { run: () => Effect.succeed(null) },
          count: { run: () => Effect.succeed({ text: 1 }) },
          hi: { run: () => Effect.succeed("hi") },
          fail: { run: () => Effect.fail(ActionFailed.failed("the disk is full")) },
        };
      }),
  });
  return { definition, inputs };
};

export const UiApi = Plugin.api("test/ui", {});

type Script<A> = Effect.Effect<
  A,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof TranscriptApi.name>
  | Uses<typeof ToolsApi.name>
  | Scope.Scope
>;

type Definition = Kernel.Enabled["definition"];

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

// Starts a kernel on dir with the model endpoint answering `replies`, runs script as test/ui
// once every plugin is up, and stops the kernel when the script ends.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
  more: Effect.Effect<void, never, Hooks> = Effect.void,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const done = yield* Deferred.make<A, ActionFailed>();
    const ui = Plugin.define(UiApi, {
      requires: [LoopApi, TranscriptApi, ToolsApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* more;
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
      ...plugins.map((definition, at) => ({ definition, name: `plugin-${at}` })),
      { definition: ui, name: "ui" },
    ];
    const settings = { authFile: yield* authFile(dir) };
    yield* makeDirectories(enabled.map(({ name }) => `${dir}/${name}`));
    const result = yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          Kernel.layer({
            plugins: enabled.map(({ definition, name }) => ({
              definition,
              settings: name === "models" ? settings : {},
              paths: { data: `${dir}/${name}`, user: `${dir}/user`, homedir: `${dir}/home` },
            })),
          }),
        ),
        Deferred.await(done),
      ),
    );
    return { result, bodies: fake.bodies };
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

// Creates S1 in cwd and sends it one input.
export const ask = (text: string, cwd = "/tmp/w") =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });
    yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text });
  });

export const kinds = (entries: ReadonlyArray<Entry>) => entries.map(({ kind }) => kind);

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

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

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);
