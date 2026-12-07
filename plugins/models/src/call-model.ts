import * as Effect from "effect/Effect";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { extractProviderRetryHint } from "@oh-my-pi/pi-ai/utils/retry-after";
import type { Context, ModelError, ModelRef, ProviderResult } from "@pico/plugin-api";
import { catalogModel, type CatalogModel } from "./catalog.ts";
import type { Credentials, Refusal } from "./credentials.ts";
import { modelErrorOf, transientError } from "./model-error.ts";
import { replyOf } from "./reply.ts";
import { type Fetch, retryGuard } from "./retry-guard.ts";
import { requestOf } from "./request.ts";
import { asBuiltTransport, transportOf } from "./transport.ts";

export type ModelRequest = Pick<Context, "system" | "actions" | "messages">;

const rejected = (message: string): ModelError => ({ _tag: "Rejected", message });

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const refusalText: Record<Refusal, (provider: string, file: string) => string> = {
  NoCredentials: (provider, file) =>
    `found no credentials for ${provider} in ${file}; log in to ${provider} with omp, or set authFile in [plugins."pico/models"]`,
  Sealed: (provider, file) =>
    `the ${provider} login in ${file} is sealed with omp's key in the system keychain, which pico does not read; pico cannot use a sealed omp login until it has a login of its own`,
  Expired: (provider, file) =>
    `the ${provider} login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to ${provider} again with omp`,
};

// pi-ai words a refused login with omp's own commands, such as /login github-copilot.
const inPicoWords = (error: ModelError, provider: string, file: string): ModelError =>
  error._tag === "Rejected" && error.status === 401
    ? { ...error, message: refusalText.Expired(provider, file) }
    : error;

const jwt = /eyJ[\w-]+\.[\w-]+\.[\w-]+/gu;

// A provider may echo a credential it was sent in its error text, which pico.db would then keep:
// a stored key, a credential header pi-ai derived from it, or a token pi-ai fetched and sent in
// the request body, such as Devin's JWT. The text may hold the JSON body the provider answered,
// where the credential is JSON-escaped, and some JSON writers also escape "/" as "\/".
const escapedForms = (secret: string): ReadonlyArray<string> => {
  const escaped = JSON.stringify(secret).slice(1, -1);
  return [secret, escaped, escaped.replaceAll("/", "\\/")];
};

const redacted = (error: ModelError, secrets: ReadonlyArray<string>): ProviderResult => ({
  _tag: "Error",
  error: {
    ...error,
    message: secrets
      .flatMap(escapedForms)
      .sort((a, b) => b.length - a.length)
      .reduce((text, secret) => text.replaceAll(secret, "***"), error.message)
      .replace(jwt, "***"),
  },
});

export const modelCaller = (credentials: Credentials, given: Fetch | undefined) => {
  const send = (target: CatalogModel, ref: ModelRef, request: ModelRequest, session?: string) =>
    Effect.gen(function* () {
      const key = yield* credentials.key(target.provider, {
        ...(session === undefined ? {} : { sessionId: session }),
        modelId: target.id,
      });
      const reasoning = THINKING_EFFORTS.find((effort) => effort === ref.effort);
      const { sent, guard } = yield* Effect.promise((interrupt) => {
        const guard = retryGuard(transportOf(target, given), interrupt);
        return streamSimple(target, requestOf(request, target), {
          apiKey: key.apiKey,
          signal: guard.signal,
          fetch: asBuiltTransport(target, guard.fetch),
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
      const observed: ModelError =
        guard.stopped() && first !== undefined
          ? transientError(
              first.message,
              first.after ?? extractProviderRetryHint(target.provider, first.message),
              first.status,
            )
          : "error" in sent
            ? rejected(sent.error)
            : modelErrorOf(sent.message, target.contextWindow ?? undefined, first?.after);
      const refusal = key.refusal();
      const error: ModelError =
        refusal === undefined
          ? observed
          : {
              ...rejected(refusalText[refusal](target.provider, credentials.file)),
              ...(observed._tag === "Rejected" && observed.status !== undefined
                ? { status: observed.status }
                : {}),
            };
      return redacted(inPicoWords(error, target.provider, credentials.file), [
        ...key.sent(),
        ...guard.secrets(),
      ]);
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
