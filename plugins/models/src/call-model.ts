import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import type { Context, ModelRef, ProviderResult } from "@pico/plugin-api";
import { catalogModel, type CatalogModel } from "./catalog.ts";
import type { Credentials } from "./credentials.ts";
import { modelErrorOf } from "./model-error.ts";
import { replyOf } from "./reply.ts";
import { requestOf } from "./request.ts";

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type ModelRequest = Pick<Context, "system" | "actions" | "messages">;

const rejected = (message: string): ProviderResult => ({
  _tag: "Error",
  error: { _tag: "Rejected", message },
});

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

// The transport pi-ai picks when it is given no fetch (pi-ai utils/transport-fetch.ts).
const defaultFetch = (target: CatalogModel): Fetch | undefined =>
  target.provider === "anthropic" && target.api === "anthropic-messages" ? undefined : fetch;

export const modelCaller = (credentials: Credentials, given: Fetch | undefined) => {
  const send = (target: CatalogModel, ref: ModelRef, request: ModelRequest, session?: string) =>
    Effect.gen(function* () {
      const key = yield* credentials.key(target.provider, {
        ...(session === undefined ? {} : { sessionId: session }),
        modelId: target.id,
      });
      const reasoning = THINKING_EFFORTS.find((effort) => effort === ref.effort);
      const transport = given ?? defaultFetch(target);
      const sent = yield* Effect.result(
        Effect.tryPromise({
          try: (signal) =>
            streamSimple(target, requestOf(request, target), {
              apiKey: key.apiKey,
              signal,
              loopGuard: { enabled: false },
              acceptEmptyResponse: true,
              ...(session === undefined ? {} : { sessionId: session }),
              ...(reasoning === undefined ? {} : { reasoning }),
              ...(transport === undefined ? {} : { fetch: transport }),
            }).result(),
          catch: reason,
        }),
      );
      if (
        Result.isSuccess(sent) &&
        sent.success.stopReason !== "error" &&
        sent.success.stopReason !== "aborted"
      )
        return replyOf(sent.success);
      const refusal = key.refusal();
      if (refusal === "NoCredentials")
        return rejected(
          `found no credentials for ${target.provider} in ${credentials.file}; log in to ${target.provider} with omp, or set authFile in [plugins."pico/models"]`,
        );
      if (refusal === "Expired")
        return rejected(
          `the ${target.provider} login in ${credentials.file} has expired or was refused, and pico does not renew omp's logins; log in to ${target.provider} again with omp`,
        );
      return Result.isSuccess(sent)
        ? ({
            _tag: "Error",
            error: modelErrorOf(sent.success, target.contextWindow ?? undefined),
          } as const)
        : rejected(sent.failure);
    }).pipe(Effect.catch((message) => Effect.succeed(rejected(message))));

  return (
    ref: ModelRef,
    request: ModelRequest,
    session?: string,
  ): Effect.Effect<ProviderResult> => {
    const target = catalogModel(ref);
    if (typeof target !== "string") return send(target, ref, request, session);
    return Effect.succeed(
      rejected(
        session === undefined
          ? target
          : `${target}; choose another model for this session with models_select`,
      ),
    );
  };
};
