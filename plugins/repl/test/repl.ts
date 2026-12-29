// Runs pico/repl on a real kernel with the real pico/transcript, pico/models and pico/pi-providers, whose
// requests a fetch double of Anthropic's endpoint answers, pico/loop and pico/tools, beside
// acme/probe, whose tools the cells call, and test/ui, which runs the test's script. Each cell runs
// in a real Bun process.
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { models } from "@usepico/models";
import { fable } from "@usepico/models/testing";
import { anthropicPiProviders, fakeAnthropic, type Reply } from "@usepico/pi-providers/testing";
import { repl } from "@usepico/repl";
import { ReplApi } from "@usepico/repl/api";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { runEnds, toolResults, until } from "@usepico/loop/testing";
export { fable } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA00Y5ZJ9J6DJ1N2CK3M");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export const ProbeApi = Plugin.api("acme/probe", {
  actions: {
    wait: Action.define({
      description: "Wait some milliseconds.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({ ms: Schema.Int }),
      output: Schema.Struct({ waited: Schema.Int }),
    }),
    where: Action.define({
      description: "Tell where it was called from.",
      input: Schema.Struct({ cwd: Schema.String, session: Schema.String }),
      output: Schema.Struct({ cwd: Schema.String, session: Schema.String }),
    }),
    note: Action.define({
      description: "Keep a note about the printer.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ kept: Schema.String }),
    }),
    hang: Action.define({
      description: "Wait until stopped.",
      timeout: Duration.minutes(5),
      output: Schema.String,
    }),
    hold: Action.define({
      description: "Wait until released, even when stopped.",
      timeout: Duration.minutes(5),
      output: Schema.String,
    }),
  },
});

// acme/probe registers wait, where, hang and hold as eager tools and note as a deferred one, which S2
// does not get. It counts the waits that run at once, and signals when hang and hold start.
export const probePlugin = Effect.gen(function* () {
  const note = {
    tool: "probe_note",
    action: ProbeApi.actions.note.name,
    mode: "deferred",
  } as const;
  const hanging = yield* Deferred.make<void>();
  const holding = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  const counts = { running: 0, most: 0 };
  const definition = Plugin.define(ProbeApi, {
    requires: [ToolsApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.register,
          (registered) =>
            Effect.succeed([
              ...registered,
              {
                group: "probe",
                description: "Checks how cells call tools.",
                tools: [
                  { tool: "probe_wait", action: ProbeApi.actions.wait.name, mode: "eager" },
                  {
                    tool: "probe_where",
                    action: ProbeApi.actions.where.name,
                    mode: "eager",
                    context: ["cwd", "session"],
                  },
                  { tool: "probe_hang", action: ProbeApi.actions.hang.name, mode: "eager" },
                  { tool: "probe_hold", action: ProbeApi.actions.hold.name, mode: "eager" },
                  note,
                ],
              } as const,
            ]),
          { stage: "extend" },
        );
        yield* Hooks.on(
          ToolsApi.hooks["session-tools"],
          (value) =>
            Effect.succeed(
              value.session === S2
                ? {
                    ...value,
                    groups: value.groups.map((group) => ({
                      ...group,
                      tools: group.tools.filter(({ tool }) => tool !== note.tool),
                    })),
                  }
                : value,
            ),
          { stage: "filter" },
        );
        return {
          wait: {
            run: ({ ms }) =>
              Effect.gen(function* () {
                counts.running += 1;
                counts.most = Math.max(counts.most, counts.running);
                yield* Effect.sleep(Duration.millis(ms));
                counts.running -= 1;
                return { waited: ms };
              }),
          },
          where: { run: (where) => Effect.succeed(where) },
          note: { run: ({ text }) => Effect.succeed({ kept: text }) },
          hang: { run: () => Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never) },
          hold: {
            run: () =>
              Effect.uninterruptible(
                Effect.andThen(
                  Deferred.succeed(holding, undefined),
                  Effect.as(Deferred.await(released), "released"),
                ),
              ),
          },
        };
      }),
  });
  return { definition, hanging, holding, released, counts };
});

const AliasApi = Plugin.api("acme/alias", {});

// acme/alias registers code_cell, a tool of another name than repl that runs pico/repl/run.
export const replAliasPlugin = Plugin.define(AliasApi, {
  requires: [ToolsApi],
  setup: () =>
    Hooks.on(
      ToolsApi.hooks.register,
      (registered) =>
        Effect.succeed([
          ...registered,
          {
            group: "alias",
            description: "Runs cells under another name.",
            tools: [
              {
                tool: "code_cell",
                action: ReplApi.actions.run.name,
                mode: "eager",
                context: ["cwd", "session"],
              },
            ],
          } as const,
        ]),
      { stage: "extend" },
    ),
});

type Definition = Kernel.Enabled["definition"];

// Starts a kernel on dir with the model endpoint answering `replies`, runs script once every plugin
// is up, and stops the kernel when the script ends.
export const withKernel = <A>(
  dir: string,
  replies: ReadonlyArray<Reply>,
  plugins: ReadonlyArray<Definition>,
  script: Script<A>,
  more: Effect.Effect<void, never, Hooks> = Effect.void,
) =>
  Effect.gen(function* () {
    const fake = fakeAnthropic(replies);
    const piProviders = yield* anthropicPiProviders(fake, dir);
    const result = yield* boot(
      [
        ["transcript", transcript],
        ["images", images],
        ["models", models],
        ...piProviders.mounts,
        ["loop", loop],
        ["tools", tools],
        ["repl", repl],
        ...plugins.map((definition, at) => [`plugin-${at}`, definition] as const),
      ],
      script,
      { dir, handlers: more },
    );
    return { result, bodies: fake.bodies };
  });

export interface Answer {
  readonly failed: boolean;
  readonly text: string;
}

// Runs a cell in session through pico/repl/run, as pico/tools does for a model's call.
export const cell = (
  session: SessionId,
  cwd: string,
  code: string,
  options: { readonly reset?: boolean; readonly timeout?: number } = {},
) =>
  Effect.match(Actions.call(ReplApi.actions.run, { session, cwd, code, ...options }), {
    onFailure: ({ message }): Answer => ({ failed: true, text: message }),
    onSuccess: (text): Answer => ({ failed: false, text }),
  });

// Creates session in cwd and sends it one input.
export const ask = (session: SessionId, cwd: string, text: string) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });
    yield* Actions.call(LoopApi.actions.send, { session, id: I1, text });
  });

const alive = (pid: number) => Effect.isSuccess(Effect.try(() => process.kill(pid, 0)));

// Whether a process with this pid runs, waiting up to 2 seconds for one that was killed to go.
export const runs = (pid: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 40; tries++) {
      if (!(yield* alive(pid))) return false;
      yield* Effect.sleep(Duration.millis(50));
    }
    return true;
  });

// process.kill reads 0 and negative numbers as process groups, 0 as the caller's own.
const isPid = (pid: number) => Number.isInteger(pid) && pid > 1;

export const readPid = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* Effect.orDie(fs.readFileString(path));
    const pid = Number(text);
    if (!isPid(pid)) return yield* Effect.die(new Error(`${path} holds no pid but "${text}"`));
    return pid;
  });

// Waits until no process has this pid; one that never exits fails the test on its timeout.
export const exits = (pid: number) =>
  Effect.gen(function* () {
    if (!isPid(pid)) return yield* Effect.die(new Error(`not a pid: ${pid}`));
    for (;;) {
      if (!(yield* alive(pid))) return;
      yield* Effect.sleep(Duration.millis(50));
    }
  });

// Code that writes text, a JavaScript expression, to path in one rename, so a reader never sees part of it.
export const writeAtOnce = (path: string, text: string) =>
  `await Bun.write("${path}.part", ${text});
(await import("node:fs")).renameSync("${path}.part", "${path}");`;
