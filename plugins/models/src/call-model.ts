import * as Effect from "effect/Effect";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { extractProviderRetryHint } from "@oh-my-pi/pi-ai/utils/retry-after";
import type { Context, ModelError, ModelRef, ProviderResult } from "@pico/plugin-api";
import { catalogModel, type CatalogModel } from "./catalog.ts";
import type { Credentials } from "./credentials.ts";
import { modelErrorOf, transientError } from "./model-error.ts";
import { replyOf } from "./reply.ts";
import { type Fetch, retryGuard } from "./retry-guard.ts";
import { requestOf } from "./request.ts";

export type ModelRequest = Pick<Context, "system" | "actions" | "messages">;

const rejected = (message: string): ModelError => ({ _tag: "Rejected", message });

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

// A provider may echo the key it was sent in its error text, which pico.db would then keep.
const redacted = (error: ModelError, secrets: ReadonlyArray<string>): ProviderResult => ({
  _tag: "Error",
  error: {
    ...error,
    message: secrets.reduce((text, secret) => text.replaceAll(secret, "***"), error.message),
  },
});

const coworkFetch: Fetch = async (input, init) =>
  (await import("@oh-my-pi/pi-ai/providers/cowork-fetch")).coworkFetch(input, init);

// The transport pi-ai picks when it is given no fetch (pi-ai utils/transport-fetch.ts).
const defaultFetch = (target: CatalogModel): Fetch =>
  target.provider === "anthropic" && target.api === "anthropic-messages" ? coworkFetch : fetch;

export const modelCaller = (credentials: Credentials, given: Fetch | undefined) => {
  const send = (target: CatalogModel, ref: ModelRef, request: ModelRequest, session?: string) =>
    Effect.gen(function* () {
      const key = yield* credentials.key(target.provider, {
        ...(session === undefined ? {} : { sessionId: session }),
        modelId: target.id,
      });
      const reasoning = THINKING_EFFORTS.find((effort) => effort === ref.effort);
      const transport = given ?? defaultFetch(target);
      const { sent, guard } = yield* Effect.promise((interrupt) => {
        const guard = retryGuard(transport, interrupt);
        return streamSimple(target, requestOf(request, target), {
          apiKey: key.apiKey,
          signal: guard.signal,
          fetch: guard.fetch,
          onSseEvent: guard.onSseEvent,
          loopGuard: { enabled: false },
          acceptEmptyResponse: true,
          ...(session === undefined ? {} : { sessionId: session }),
          ...(reasoning === undefined ? {} : { reasoning }),
        })
          .result()
          .then(
            (message) => ({ sent: { message }, guard }),
            (error: unknown) => ({ sent: { error: reason(error) }, guard }),
          );
      });
      const first = guard.failure();
      if (
        !guard.stopped() &&
        "message" in sent &&
        !["error", "aborted"].includes(sent.message.stopReason)
      )
        return replyOf(sent.message);
      const refusal = key.refusal();
      const error: ModelError =
        refusal === "NoCredentials"
          ? rejected(
              `found no credentials for ${target.provider} in ${credentials.file}; log in to ${target.provider} with omp, or set authFile in [plugins."pico/models"]`,
            )
          : refusal === "Expired"
            ? rejected(
                `the ${target.provider} login in ${credentials.file} has expired or was refused, and pico does not renew omp's logins; log in to ${target.provider} again with omp`,
              )
            : guard.stopped() && first !== undefined
              ? transientError(
                  first.message,
                  first.after ?? extractProviderRetryHint(target.provider, first.message),
                  first.status,
                )
              : "error" in sent
                ? rejected(sent.error)
                : modelErrorOf(sent.message, target.contextWindow ?? undefined, first?.after);
      return redacted(error, key.sent());
    }).pipe(
      Effect.scoped,
      Effect.catch((message) =>
        Effect.succeed({ _tag: "Error", error: rejected(message) } as const),
      ),
    );

  return (
    ref: ModelRef,
    request: ModelRequest,
    session?: string,
  ): Effect.Effect<ProviderResult> => {
    const target = catalogModel(ref);
    if (typeof target !== "string") return send(target, ref, request, session);
    return Effect.succeed({
      _tag: "Error",
      error: rejected(
        session === undefined
          ? target
          : `${target}; choose another model for this session with models_select`,
      ),
    });
  };
};
