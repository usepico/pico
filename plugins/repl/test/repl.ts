// Runs pico/repl on a real kernel with the real pico/transcript, pico/models, whose requests a fetch
// double of Anthropic's endpoint answers, pico/loop, pico/tools, pico/jobs, pico/shell and
// pico/profiles, beside acme/probe, whose tools the cells call, and test/ui, which runs the test's
// script. Each cell runs in a real Bun process.
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jobs } from "@usepico/jobs";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel as boot } from "@usepico/kernel/testing";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import { authFile, fable, fakeAnthropic, type Reply } from "@usepico/models/testing";
import { profiles } from "@usepico/profiles";
import { repl } from "@usepico/repl";
import { ReplApi } from "@usepico/repl/api";
import { shell } from "@usepico/shell";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export { fable } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA00Y5ZJ9J6DJ1N2CK3M");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

// A profile that hides acme/probe's note tool.
export const profileSettings = { profiles: { "no-notes": { deny: ["acme/probe/note"] } } };

export const ProbeApi = Plugin.api("acme/probe", {
  actions: {
    wait: Action.command({
      description: "Wait some milliseconds.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({ ms: Schema.Int }),
      output: Schema.Struct({ waited: Schema.Int }),
    }),
    note: Action.command({
      description: "Keep a note about the printer.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ kept: Schema.String }),
    }),
    hang: Action.command({
      description: "Wait until stopped.",
      timeout: Duration.minutes(5),
      output: Schema.String,
    }),
    hold: Action.command({
      description: "Wait until released, even when stopped.",
      timeout: Duration.minutes(5),
      output: Schema.String,
    }),
  },
});

// acme/probe exposes wait, hang and hold as eager tools and note as a deferred one. It counts the
// waits that run at once, and signals when hang and hold start.
export const probePlugin = Effect.gen(function* () {
  const hanging = yield* Deferred.make<void>();
  const holding = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  const counts = { running: 0, most: 0 };
  const definition = Plugin.define(ProbeApi, {
    requires: [ToolsApi],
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
                  group: "probe",
                  description: "Checks how cells call tools.",
                  tools: [
                    { tool: "probe_wait", action: ProbeApi.actions.wait.name, mode: "eager" },
                    { tool: "probe_hang", action: ProbeApi.actions.hang.name, mode: "eager" },
                    { tool: "probe_hold", action: ProbeApi.actions.hold.name, mode: "eager" },
                    { tool: "probe_note", action: ProbeApi.actions.note.name, mode: "deferred" },
                  ],
                } as const,
              ],
            }),
          { stage: "extend" },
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

const AliasApi = Plugin.api("acme/alias", {
  actions: {
    repl: Action.command({ description: "Read eval print.", output: Schema.String }),
  },
});

// acme/alias exposes a tool of its own named repl, so pico/tools renames one of the two.
export const replAliasPlugin = Plugin.define(AliasApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              {
                group: "alias",
                description: "Shadows repl.",
                tools: [{ tool: "repl", action: AliasApi.actions.repl.name, mode: "eager" }],
              } as const,
              ...exposed.groups,
            ],
          }),
        { stage: "extend" },
      );
      return { repl: { run: () => Effect.succeed("read") } };
    }),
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
        ["jobs", jobs],
        ["shell", shell],
        ["profiles", profiles, profileSettings],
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

export const toolResults = (entries: ReadonlyArray<Entry>) =>
  entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data);

// Creates session in cwd and sends it one input.
export const ask = (session: SessionId, cwd: string, text: string) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });
    yield* Actions.call(LoopApi.actions.send, { session, id: I1, text });
  });

// Whether a process with this pid runs, waiting up to 2 seconds for one that was killed to go.
export const runs = (pid: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 40; tries++) {
      try {
        process.kill(pid, 0);
      } catch {
        return false;
      }
      yield* Effect.sleep(Duration.millis(50));
    }
    return true;
  });
