// Runs pico/profiles on a real kernel with the real pico/transcript, pico/models and pico/pi, whose
// requests a fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside test
// plugins that expose tools or define profiles, and a test plugin that calls the loop's and
// profiles' actions. As the host does, it leaves pico/profiles out when its table in pico.toml does
// not decode with the plugin's settings.
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaParser from "effect/SchemaParser";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin, type Stage } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPi, fakeAnthropic, type Reply } from "@usepico/pi/testing";
import { profiles } from "@usepico/profiles";
import { type Profile, ProfilesApi } from "@usepico/profiles/api";
import { tools } from "@usepico/tools";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir, untilSleeping, warningsInto } from "@usepico/kernel/testing";
export { toolResults } from "@usepico/loop/testing";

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

export const exposing = (group: ToolGroup) =>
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

export const kitPlugin = (
  define: (all: ReadonlyArray<Profile>) => Effect.Effect<ReadonlyArray<Profile>>,
  stage: Stage = "extend",
) =>
  Plugin.define(Plugin.api("acme/kit", {}), {
    requires: [ProfilesApi],
    setup: () => Hooks.on(ProfilesApi.hooks.define, define, { stage }),
  });

export const readOnly = { name: "acme/ro", allow: ["acme/notes/*"], deny: ["acme/notes/write"] };

// acme/kit, which defines acme/ro, does before(n) first when define runs for the nth time, and counts
// those runs.
export const countingKit = (before: (run: number) => Effect.Effect<void> = () => Effect.void) => {
  let runs = 0;
  const definition = kitPlugin((all) =>
    Effect.suspend(() => Effect.as(before(++runs), [...all, readOnly])),
  );
  return { definition, runs: () => runs };
};

export const appending =
  (...more: ReadonlyArray<Profile>) =>
  (all: ReadonlyArray<Profile>) =>
    Effect.succeed([...all, ...more]);

type Request = typeof LoopApi.hooks.request.value.Type;

type Definition = Kernel.Enabled["definition"];

export type Table = Readonly<Record<string, unknown>>;

// Decodes the plugin's table in pico.toml with the options the host decodes settings with.
export const decodedAsHost = (table: Table) =>
  SchemaParser.decodeResult(profiles.settings ?? Schema.Never, {
    onExcessProperty: "error",
    errors: "all",
  })(table);

const profilesWith = (table: Table) => {
  const decoded = decodedAsHost(table);
  return Result.isSuccess(decoded) ? [["profiles", profiles, decoded.success] as const] : [];
};

const keeping = (requests: Array<Request>) =>
  Hooks.on(
    LoopApi.hooks.request,
    (request) => Effect.sync(() => (requests.push(request), request)),
    {
      stage: "final",
    },
  );

// Starts a kernel on dir with pico/transcript, pico/models, pico/loop, pico/tools, pico/profiles with
// `table` as its table in pico.toml, and `plugins`, the model endpoint answering `replies`, runs
// script once every plugin is up, and stops the kernel when the script ends. Each request is kept as
// the last handler of the request hook sees it.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  table: Table,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const requests: Array<Request> = [];
    const pi = yield* anthropicPi(fake, dir);
    const result = yield* boot(
      [
        ["transcript", transcript],
        ["images", images],
        ["models", models],
        ["pi", pi.definition, pi.settings],
        ["loop", loop],
        ["tools", tools],
        ...profilesWith(table),
        ...plugins.map((plugin, at) => [`plugin-${at}`, plugin] as const),
      ],
      script,
      { dir, handlers: keeping(requests) },
    );
    return { result, bodies: fake.bodies, requests };
  });

// Creates the session, unless it exists, sends it its nth input and waits for the run it starts to end.
export const turn = (session: SessionId, n: Turn) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });
    yield* Actions.call(LoopApi.actions.send, { session, id: inputs[n], text: "有什么工具" });
    return yield* until(session, runEnds(n));
  });

export const assign = (session: SessionId, profile: string) =>
  Actions.call(ProfilesApi.actions.assign, { session, profile });

export const profileOf = (session: SessionId) => Actions.call(ProfilesApi.actions.of, { session });
