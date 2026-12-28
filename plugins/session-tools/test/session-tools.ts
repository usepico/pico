// Runs pico/session-tools on a real kernel with the real pico/transcript, pico/loop, pico/tools,
// pico/jobs and pico/sessions, a pico/models double whose requests the test answers per session,
// optionally pico/profiles with the profiles the test defines and pico/titles with pico/completion,
// and a test plugin that runs the test's script. Each plugin keeps its data under dir, so a second run
// on the same dir restarts on it.
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { completion } from "@usepico/completion";
import { jobs } from "@usepico/jobs";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, toolResults, until } from "@usepico/loop/testing";
import { type ModelRef, ModelsApi } from "@usepico/models/api";
import { calls, type ReplyInput, type ReplyOutput } from "@usepico/models/testing";
import { profiles } from "@usepico/profiles";
import { type Profile, ProfilesApi } from "@usepico/profiles/api";
import { sessionTools } from "@usepico/session-tools";
import { sessions } from "@usepico/sessions";
import { settingsMount } from "@usepico/settings/testing";
import { titles } from "@usepico/titles";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import type * as Kernel from "@usepico/kernel";

export { tempDir, untilSleeping, warningsInto } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export { text } from "@usepico/models/testing";

export const R1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");

export const opus: ModelRef = { provider: "anthropic", model: "claude-opus-9", effort: "high" };
export const sonnet: ModelRef = { provider: "anthropic", model: "claude-sonnet-9" };
export const nope: ModelRef = { provider: "anthropic", model: "claude-nope" };

interface Request {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
}

// A pico/models double that takes every model but nope: each request waits until the test answers
// it, and the test takes the requests of each session, by the cacheKey the loop sets to the session,
// in turn.
export const scriptedModels = Effect.sync(() => {
  const queues = new Map<string, Queue.Queue<Request>>();
  const queueOf = (session: string) =>
    Effect.map(Queue.unbounded<Request>(), (made) => {
      const queue = queues.get(session) ?? made;
      queues.set(session, queue);
      return queue;
    });
  const seen: Array<ReplyInput> = [];
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: {
          run: ({ model }) =>
            model.model === nope.model
              ? ActionFailed.failed(`${model.provider} has no model ${model.model}`)
              : Effect.succeed({ contextWindow: null }),
        },
        list: { run: () => Effect.succeed([]) },
        reply: {
          run: (input: ReplyInput) =>
            Effect.gen(function* () {
              const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
              seen.push(input);
              yield* Queue.offer(yield* queueOf(input.cacheKey ?? ""), { input, answer });
              return yield* Deferred.await(answer);
            }),
        },
      }),
  });
  return {
    definition,
    seen,
    next: (session: SessionId) => Effect.flatMap(queueOf(session), Queue.take),
  };
});

export type ScriptedModels = Effect.Success<typeof scriptedModels>;

// Answers the session's next request with output, and returns that request.
export const answer = (models: ScriptedModels, session: SessionId, output: ReplyOutput) =>
  Effect.tap(models.next(session), (request) => Deferred.succeed(request.answer, output));

type Definition = Kernel.Enabled["definition"];

const defining = (defined: ReadonlyArray<Profile>) =>
  Plugin.define(Plugin.api("acme/defining", {}), {
    requires: [ProfilesApi],
    setup: () =>
      Hooks.on(ProfilesApi.hooks.define, (all) => Effect.succeed([...all, ...defined]), {
        stage: "extend",
      }),
  });

export interface Options {
  readonly profiles?: ReadonlyArray<Profile>;
  readonly titles?: false | Definition;
  readonly sessionTools?: false;
  readonly sessions?: Definition;
  readonly profilesPlugin?: Definition;
  readonly more?: ReadonlyArray<Definition>;
}

// Starts a kernel on dir, runs script once every plugin is up, and stops the kernel when the script
// ends. pico/profiles runs only when the test defines profiles, and pico/titles unless titles is
// false.
export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: Options = {},
) =>
  withKernel(
    [
      settingsMount,
      ["transcript", transcript],
      ["models", models.definition],
      ["completion", completion],
      ["loop", loop],
      ["tools", tools],
      ["jobs", jobs],
      ["sessions", options.sessions ?? sessions],
      ...(options.sessionTools === false ? [] : [["session-tools", sessionTools] as const]),
      ...(options.titles === false ? [] : [["titles", options.titles ?? titles] as const]),
      ...(options.profiles === undefined
        ? []
        : [
            ["profiles", options.profilesPlugin ?? profiles] as const,
            ["defining", defining(options.profiles)] as const,
          ]),
      ...(options.more ?? []).map((definition, at) => [`more-${at}`, definition] as const),
    ],
    script,
    { dir },
  );

export const create = (session: SessionId, cwd: string) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: opus });

// Creates the session in cwd, with opus as its model, and sends it a user message, which starts a run.
export const started = (session: SessionId, cwd: string, said = "开始") =>
  Effect.andThen(
    create(session, cwd),
    Actions.call(LoopApi.actions.send, { session, id: I1, text: said }),
  );

const SpawnedOutput = Schema.Struct({ output: Schema.Struct({ session: SessionId }) });

// Answers the parent's next request with a call of tool, then waits for the call's result, and
// returns the request and the result.
export const callVia = (
  models: ScriptedModels,
  parent: SessionId,
  tool: string,
  input: Schema.Json,
) =>
  Effect.gen(function* () {
    const before = toolResults(yield* readAll(parent)).length;
    const request = yield* answer(models, parent, calls(tool, input, `call_${before + 1}`));
    const entries = yield* until(parent, (all) => toolResults(all).length > before);
    return { request, result: toolResults(entries).at(-1) };
  });

// Answers the parent's next request with a session_spawn call and returns the child's id too.
export const spawnVia = (models: ScriptedModels, parent: SessionId, input: Schema.Json) =>
  Effect.map(callVia(models, parent, "session_spawn", input), ({ request, result }) => {
    const child = Schema.decodeUnknownOption(SpawnedOutput)(result);
    return {
      request,
      result,
      child: child._tag === "Some" ? child.value.output.session : undefined,
    };
  });

export const toolNames = (request: Request) => (request.input.tools ?? []).map(({ name }) => name);
