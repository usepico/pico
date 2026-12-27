// Runs pico/tools on a real kernel with the real pico/transcript, pico/models and pico/pi, whose
// requests a fetch double of Anthropic's endpoint answers, and pico/loop, beside test plugins whose
// actions the tools run, and a test plugin that calls the loop's actions.
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Kernel from "@usepico/kernel";
import { type Script, tempDir, withKernel as boot } from "@usepico/kernel/testing";
import { ActionFailed, Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPi, fakeAnthropic, type Reply } from "@usepico/pi/testing";
import { tools } from "@usepico/tools";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";

export { untilSleeping, warningsInto } from "@usepico/kernel/testing";
export { runEnds, toolResults, until } from "@usepico/loop/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.define({
      description: "Add a todo with this title.",
      input: Schema.Struct({ title: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.define({ description: "List the open todos.", output: Schema.String }),
    archive: Action.define({ description: "Archive finished todos.", output: Schema.String }),
  },
});

const todoGroup: ToolGroup = {
  group: "todo",
  description: "Tracks the user's todos.",
  tools: [
    { tool: "todo_add", action: TodoApi.actions.add.name, mode: "eager" },
    { tool: "todo_list", action: TodoApi.actions.list.name, mode: "deferred" },
    { tool: "todo_archive", action: TodoApi.actions.archive.name, mode: "deferred" },
  ],
};

// acme/todo keeps its todos in memory and exposes the groups it is given.
export const todoPlugin = (groups: ReadonlyArray<ToolGroup> = [todoGroup]) => {
  const titles: Array<string> = [];
  const definition = Plugin.define(TodoApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.expose,
          (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, ...groups] }),
          { stage: "extend" },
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
    list: Action.define({ description: "List mail threads.", output: Schema.String }),
    archive: Action.define({
      description: "Archive mail threads older than a date.",
      input: Schema.Struct({ before: Schema.String }),
      output: Schema.String,
    }),
    send: Action.define({
      description: "Send a mail.",
      input: Schema.Struct({ to: Schema.String, text: Schema.String }),
      output: Schema.String,
    }),
  },
});

const mailGroup: ToolGroup = {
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

// The milliseconds acme/kit's slow takes, just under the hour pico/tools gives a tool.
export const slowFor = 59 * 60_000;

export const KitApi = Plugin.api("acme/kit", {
  actions: {
    hang: Action.define({
      description: "Wait until stopped.",
      timeout: Duration.seconds(5),
      output: Schema.String,
    }),
    slow: Action.define({
      description: "Finish after 59 minutes.",
      timeout: Duration.hours(1),
      output: Schema.String,
    }),
    count: Action.define({
      description: "Count the words in a text.",
      input: Schema.Struct({ text: Schema.String, words: Schema.optionalKey(Schema.Int) }),
      output: Schema.Int,
    }),
    watch: Action.define({ description: "Each change.", stream: true, output: Schema.String }),
  },
});

// acme/kit exposes the groups it is given; hang signals when it starts and when it is stopped.
export const kitPlugin = (groups: ReadonlyArray<ToolGroup>) =>
  Effect.gen(function* () {
    const hanging = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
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
                Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never).pipe(
                  Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
                ),
            },
            slow: { run: () => Effect.as(Effect.sleep(slowFor), "done") },
            count: { run: ({ text }) => Effect.succeed(text.split(" ").length) },
            watch: { run: () => Effect.succeed(Stream.empty) },
          };
        }),
    });
    return { definition, hanging, stopped };
  });

const Where = {
  cwd: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(Schema.String),
};

export const EchoApi = Plugin.api("acme/echo", {
  actions: {
    echo: Action.define({
      description: "Echo a path and where it was asked from.",
      input: Schema.Struct({ path: Schema.String, ...Where }),
      output: Schema.Struct({ path: Schema.String, ...Where, text: Schema.String }),
    }),
    bare: Action.define({
      description: "Echo a path.",
      input: Schema.Struct({ path: Schema.String }),
      output: Schema.Struct({ path: Schema.String }),
    }),
    nothing: Action.define({ description: "Answer nothing.", output: Schema.Null }),
    count: Action.define({
      description: "Answer a number as text.",
      output: Schema.Struct({ text: Schema.Finite }),
    }),
    where: Action.define({
      description: "Answer where it was asked from.",
      input: Schema.Struct(Where),
      output: Schema.Struct(Where),
    }),
    hi: Action.define({ description: "Say hi.", output: Schema.String }),
    fail: Action.define({ description: "Fail.", output: Schema.String }),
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
          where: { run: (input) => Effect.succeed(input) },
          fail: { run: () => Effect.fail(ActionFailed.failed("the disk is full")) },
        };
      }),
  });
  return { definition, inputs };
};

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly more?: Effect.Effect<void, never, Hooks>;
  readonly dir?: string;
}

// Starts a kernel on a temp directory with the model endpoint answering `replies`, runs script
// once every plugin is up, and stops the kernel when the script ends.
export const withKernel = <A>(
  replies: ReadonlyArray<Reply>,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
  { more = Effect.void, dir }: Options = {},
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const root = dir ?? (yield* tempDir);
    const pi = yield* anthropicPi(fake, root);
    const result = yield* boot(
      [
        ["transcript", transcript],
        ["images", images],
        ["models", models],
        ["pi", pi.definition, pi.settings],
        ["loop", loop],
        ["tools", tools],
        ...plugins.map((definition, at) => [`plugin-${at}`, definition] as const),
      ],
      script,
      { dir: root, handlers: more },
    );
    return { result, bodies: fake.bodies };
  });

// Creates S1 in cwd and sends it one input.
export const ask = (text: string, cwd = "/tmp/w") =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });
    yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text });
  });

export const kinds = (entries: ReadonlyArray<Entry>) => entries.map(({ kind }) => kind);
