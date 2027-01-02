import * as Effect from "effect/Effect";
import { THINKING_EFFORTS } from "@oh-my-pi/pi-catalog/effort";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { extractProviderRetryHint } from "@oh-my-pi/pi-ai/utils/retry-after";
import type { ImagesApi } from "@usepico/images/api";
import type { Actions, Uses } from "@usepico/kernel-api";
import type { CatalogModel } from "../catalog/catalog.ts";
import type { SettingsApi } from "@usepico/settings/api";
import type { Credentials, Refusal } from "../credentials.ts";
import type { ModelError, ModelRef, Reply, ReplyError } from "@usepico/models/api";
import { modelErrorOf, transientError } from "./model-error.ts";
import { partsOf, replyOf } from "./native.ts";
import { type Fetch, retryGuard } from "./retry-guard.ts";
import { type ModelRequest, requestOf } from "./request.ts";
import { asBuiltTransport, transportOf } from "./transport.ts";

const rejected = (message: string): ModelError => ({ _tag: "Rejected", message });

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const refusalText: Record<Refusal, (provider: string, file: string) => string> = {
  NoCredentials: (provider, file) =>
    `found no credentials for ${provider} in ${file}; log in to ${provider} with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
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

// A provider may echo a credential it was sent in its error text, which the caller would then
// store: a stored key, a credential header pi-ai derived from it, or a token pi-ai fetched and sent
// in the request body, such as Devin's JWT. The text may hold the JSON body the provider answered,
// where the credential is JSON-escaped, and some JSON writers also escape "/" as "\/".
const escapedForms = (secret: string): ReadonlyArray<string> => {
  const escaped = JSON.stringify(secret).slice(1, -1);
  return [secret, escaped, escaped.replaceAll("/", "\\/")];
};

const redacted = (
  model: ModelRef,
  error: ModelError,
  secrets: ReadonlyArray<string>,
): ReplyError => ({
  _tag: "Error",
  model,
  error: {
    ...error,
    message: secrets
      .flatMap(escapedForms)
      .sort((a, b) => b.length - a.length)
      .reduce((text, secret) => text.replaceAll(secret, "***"), error.message)
      .replace(jwt, "***"),
  },
});

export const modelCaller =
  (credentials: Credentials, given: Fetch | undefined) =>
  (
    target: CatalogModel,
    ref: ModelRef,
    request: ModelRequest,
    cacheKey: string | undefined,
  ): Effect.Effect<
    Reply | ReplyError,
    never,
    Actions | Uses<typeof ImagesApi.name> | Uses<typeof SettingsApi.name>
  > =>
    Effect.gen(function* () {
      const key = yield* credentials.key(target.provider, {
        ...(cacheKey === undefined ? {} : { sessionId: cacheKey }),
        modelId: target.id,
      });
      const reasoning = THINKING_EFFORTS.find((effort) => effort === ref.effort);
      const context = yield* requestOf(request, target);
      const { sent, guard } = yield* Effect.promise((interrupt) => {
        const guard = retryGuard(transportOf(target, given), interrupt);
        return streamSimple(target, context, {
          apiKey: key.apiKey,
          signal: guard.signal,
          fetch: asBuiltTransport(target, guard.fetch),
          onSseEvent: guard.onSseEvent,
          onProviderRetry: guard.onProviderRetry,
          loopGuard: { enabled: false },
          acceptEmptyResponse: true,
          ...(cacheKey === undefined ? {} : { sessionId: cacheKey }),
          ...(reasoning === undefined ? {} : { reasoning }),
        })
          .result()
          .then(
            (message) => ({ sent: { message }, guard }),
            (error: unknown) => ({ sent: { error: reason(error) }, guard }),
          );
      });
      const first = guard.failure();
      const declined = guard.declined();
      const answer =
        !guard.stopped() &&
        "message" in sent &&
        !["error", "aborted"].includes(sent.message.stopReason)
          ? sent.message
          : undefined;
      const content = answer === undefined ? undefined : partsOf(answer.content);
      if (answer !== undefined && content !== undefined && typeof content !== "string")
        return replyOf(ref, answer, content);
      const observed: ModelError =
        typeof content === "string"
          ? rejected(content)
          : guard.stopped() && first !== undefined
            ? transientError(
                first.message,
                first.after ?? extractProviderRetryHint(target.provider, first.message),
                first.status,
              )
            : declined !== undefined
              ? { _tag: "Rejected", ...declined }
              : "error" in sent
                ? rejected(sent.error)
                : modelErrorOf(sent.message, target.contextWindow ?? undefined, first?.after);
      const refusal = key.refusal();
      const error: ModelError =
        refusal === undefined
          ? observed
          : {
              ...rejected(refusalText[refusal](target.provider, key.file)),
              ...(observed._tag === "Rejected" && observed.status !== undefined
                ? { status: observed.status }
                : {}),
            };
      return redacted(ref, inPicoWords(error, target.provider, key.file), [
        ...key.sent(),
        ...guard.secrets(),
      ]);
    }).pipe(
      Effect.scoped,
      Effect.catch((message) =>
        Effect.succeed({ _tag: "Error", model: ref, error: rejected(message) } as const),
      ),
    );
