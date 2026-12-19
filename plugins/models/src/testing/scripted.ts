import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import { type ActionFailed, Plugin } from "@usepico/kernel-api";
import {
  type ModelRef,
  ModelsApi,
  type Reply,
  type ReplyPart,
  ToolCallId,
  ToolName,
} from "../api.ts";

type ReplyAction = typeof ModelsApi.actions.reply;
export type ReplyInput = ReplyAction["input"]["Type"];
export type ReplyOutput = ReplyAction["output"]["Type"];

export interface HeldRequest {
  readonly input: ReplyInput;
  readonly answer: Deferred.Deferred<ReplyOutput, ActionFailed>;
  readonly interrupted: Deferred.Deferred<void>;
}

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

// A pico/models double that takes every model: each request waits until the test answers it. A
// request whose cacheKey is in `stubborn` keeps waiting through an interrupt. `inFlight` holds the
// cacheKey of each request whose handler has not returned yet.
export const scriptedModels = Effect.gen(function* () {
  const requests = yield* Queue.unbounded<HeldRequest>();
  const seen: Array<ReplyInput> = [];
  const stubborn = new Set<string>();
  const inFlight: Array<string> = [];
  const definition = Plugin.define(ModelsApi, {
    setup: () =>
      Effect.succeed({
        check: { run: () => Effect.succeed({ contextWindow: null }) },
        reply: {
          run: (input: ReplyInput) =>
            Effect.gen(function* () {
              const answer = yield* Deferred.make<ReplyOutput, ActionFailed>();
              const interrupted = yield* Deferred.make<void>();
              const key = input.cacheKey ?? "";
              seen.push(input);
              inFlight.push(key);
              const waiting = Effect.andThen(
                Queue.offer(requests, { input, answer, interrupted }),
                Deferred.await(answer),
              );
              return yield* Effect.ensuring(
                stubborn.has(key)
                  ? Effect.uninterruptible(waiting)
                  : Effect.onInterrupt(waiting, () => Deferred.succeed(interrupted, undefined)),
                Effect.sync(() => inFlight.splice(inFlight.indexOf(key), 1)),
              );
            }),
        },
      }),
  });
  return { definition, settings: {}, requests, seen, stubborn, inFlight };
});

export type ScriptedModels = Effect.Success<typeof scriptedModels>;

export const nextRequest = (models: ScriptedModels) => Queue.take(models.requests);

export const reply = (request: HeldRequest, output: ReplyOutput) =>
  Deferred.succeed(request.answer, output);

// Answers the next request with output, and returns that request.
export const answer = (models: ScriptedModels, output: ReplyOutput) =>
  Effect.tap(nextRequest(models), (request) => reply(request, output));

export const replyWith = (content: ReadonlyArray<ReplyPart>, native?: Reply["native"]): Reply => ({
  _tag: "Reply",
  model: fable,
  content,
  stop: "end",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
  ...(native === undefined ? {} : { native }),
});

export const text = (said: string): Reply => replyWith([{ type: "text", text: said }]);

export const calls = (name: string, input: Schema.Json, id = "call_1") =>
  replyWith([{ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }]);

export const user = (said: string) => ({ role: "user", parts: [{ type: "text", text: said }] });
