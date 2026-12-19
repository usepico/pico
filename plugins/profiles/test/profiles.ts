// Runs pico/profiles on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside test plugins that
// expose tools or define profiles, and a test plugin that calls the loop's and profiles' actions.
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type * as Kernel from "@usepico/kernel";
import { type Mounted, type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { modelsPlugin } from "@usepico/models";
import { authFile, fable, fakeAnthropic, type Reply } from "@usepico/models/testing";
import { profiles } from "@usepico/profiles";
import { type Profile, ProfilesApi } from "@usepico/profiles/api";
import { tools } from "@usepico/tools";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA00Y5ZJ9J6DJ1N2CK3M");
export const S3 = SessionId.make("01KDVDNA00Z8Q2M3N4P5R6S7T8");
const inputs = {
  1: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
  2: InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS"),
  3: InputId.make("01KDVDNAZQ1DMV0N6X5KFXQ4AB"),
} as const;

type Turn = keyof typeof inputs;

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

type Definition = Kernel.Enabled["definition"];

export type Settings = Parameters<typeof profiles.setup>[0];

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

// Starts a kernel on dir with pico/transcript, pico/models, pico/loop, pico/tools and `more`, the
// model endpoint answering `replies`, runs script once every plugin is up, and stops the kernel when
// the script ends. Each request is kept as the last handler of the request hook sees it.
const booted = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  more: ReadonlyArray<Mounted>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const requests: Array<Request> = [];
    const result = yield* boot(
      [
        ["transcript", transcript],
        [
          "models",
          modelsPlugin({ fetch: fake.fetch }),
          { authFile: yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789") },
        ],
        ["loop", loop],
        ["tools", tools],
        ...more,
      ],
      script,
      { dir, handlers: keeping(requests) },
    );
    return { result, bodies: fake.bodies, requests };
  });

// Starts a kernel as booted does with pico/profiles set up with `settings` and `plugins`.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  settings: Settings,
  plugins: ReadonlyArray<Definition | Configured>,
  script: Script<A>,
) =>
  booted(
    dir,
    replies,
    [
      ["profiles", profiles, settings],
      ...plugins.map((plugin, at) =>
        "api" in plugin
          ? ([`plugin-${at}`, plugin] as const)
          : ([`plugin-${at}`, plugin.definition, plugin.settings] as const),
      ),
    ],
    script,
  );

// Starts a kernel as booted does but without pico/profiles, and sends session its nth input.
export const withoutProfiles = (
  dir: string,
  replies: ReadonlyArray<Reply>,
  plugins: ReadonlyArray<Definition>,
  session: SessionId,
  n: Turn,
) =>
  Effect.map(
    booted(
      dir,
      replies,
      plugins.map((definition, at) => [`plugin-${at}`, definition] as const),
      turn(session, n),
    ),
    ({ bodies, requests }) => ({ bodies, requests }),
  );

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
