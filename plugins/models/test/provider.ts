// Runs the real pico/models on a real kernel beside plugins that register providers of their own.
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Action, type ActionFailed, ActionName, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { models } from "@usepico/models";
import { type ModelRef, ModelsApi, type Provider } from "@usepico/models/api";
import { replyWith } from "@usepico/models/testing";

const { input, output } = ModelsApi.actions.reply;
export type ReplyInput = typeof input.Type;
export type ReplyOutput = typeof output.Type;

export const tiny: ModelRef = { provider: "acme", model: "tiny" };

export const acme: Provider = {
  provider: "acme",
  ready: true,
  reply: ActionName.make("acme/llm/reply"),
  models: [
    { model: "tiny", name: "Tiny", contextWindow: 1000, efforts: [] },
    { model: "deep", name: "Deep", contextWindow: null, efforts: ["low", "high"] },
  ],
};

export const one: ModelRef = { provider: "beta", model: "one" };

export const beta: Provider = {
  provider: "beta",
  ready: true,
  reply: ActionName.make("beta/llm/reply"),
  models: [{ model: "one", name: "One", contextWindow: 2000, efforts: [] }],
};

export const answered = replyWith([{ type: "text", text: "from acme" }]);

interface Behavior {
  readonly run?: (input: ReplyInput) => Effect.Effect<ReplyOutput, ActionFailed>;
  readonly beforeListing?: Effect.Effect<void, ActionFailed>;
  readonly timeout?: Duration.Duration;
}

const actions = {
  reply: Action.command({ description: "Send one request to a model.", input, output }),
  garble: Action.command({ description: "Garble a reply.", input, output: Schema.Json }),
};
const AcmeApi = Plugin.api("acme/llm", { actions });
const BetaApi = Plugin.api("beta/llm", { actions });

// Registers providers and keeps each request the reply action gets. The garble action answers a
// request with something that is no reply.
const registering = (
  providers: ReadonlyArray<Provider>,
  { run = () => Effect.succeed(answered), beforeListing = Effect.void, timeout }: Behavior = {},
) => {
  const requests: Array<ReplyInput> = [];
  const setup = () =>
    Effect.as(
      Hooks.on(
        ModelsApi.hooks.providers,
        (registered) => Effect.as(beforeListing, [...registered, ...providers]),
        { stage: "extend", ...(timeout === undefined ? {} : { timeout }) },
      ),
      {
        reply: {
          run: (request: ReplyInput) =>
            Effect.suspend(() => {
              requests.push(request);
              return run(request);
            }),
        },
        garble: { run: () => Effect.succeed({ _tag: "Reply" }) },
      },
    );
  return { requests, spec: { requires: [ModelsApi], setup } as const };
};

export const acmePlugin = (providers: ReadonlyArray<Provider>, behavior?: Behavior) => {
  const { requests, spec } = registering(providers, behavior);
  return { definition: Plugin.define(AcmeApi, spec), requests };
};

export const betaPlugin = (providers: ReadonlyArray<Provider>, behavior?: Behavior) => {
  const { requests, spec } = registering(providers, behavior);
  return { definition: Plugin.define(BetaApi, spec), requests };
};

export const withModels = <A>(
  plugins: ReadonlyArray<ReturnType<typeof acmePlugin | typeof betaPlugin>>,
  script: Script<A>,
) =>
  withKernel(
    [
      ["models", models],
      ...plugins.map(({ definition }, at) => [`plugin-${at}`, definition] as const),
    ],
    script,
  );

// The answer, or the message the call failed with.
const outcome = <A, R>(call: Effect.Effect<A, ActionFailed, R>) =>
  Effect.map(Effect.result(call), (result) =>
    Result.isFailure(result) ? { failed: result.failure.message } : result.success,
  );

export const check = (model: ModelRef) => outcome(Actions.call(ModelsApi.actions.check, { model }));

export const list = outcome(Actions.call(ModelsApi.actions.list, {}));

export const listReady = outcome(Actions.call(ModelsApi.actions.list, { ready: true }));

export const reply = (request: ReplyInput) =>
  outcome(Actions.call(ModelsApi.actions.reply, request));

export const ask = (model: ModelRef): ReplyInput => ({
  model,
  messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
});
