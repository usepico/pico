import { isOpenAIResponsesRefusedEncryptedReasoningError } from "@oh-my-pi/pi-ai/providers/openai-shared";
import type { ProviderRetry, RawSseEvent } from "@oh-my-pi/pi-ai/types";
import { getRetryAfterMsFromHeaders } from "@oh-my-pi/pi-ai/utils/retry-after";

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface TransientFailure {
  readonly message: string;
  readonly status?: number;
  readonly after?: number;
}

export interface RetryGuard {
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
  readonly onSseEvent: (event: RawSseEvent) => void;
  readonly onProviderRetry: (retry: ProviderRetry) => void;
  readonly declined: () => { readonly message: string; readonly status: number } | undefined;
  readonly failure: () => TransientFailure | undefined;
  readonly stopped: () => boolean;
  readonly secrets: () => ReadonlyArray<string>;
}

// The headers pi-ai reads a wait from. A part of pi-ai that resends anyway would sleep that long
// before the guard can refuse; the guard keeps the wait for the caller instead.
const waitHeaders = ["retry-after", "retry-after-ms", "x-ratelimit-reset", "x-ratelimit-reset-ms"];

const transientStatus = (status: number): boolean =>
  status === 408 || status === 409 || status === 429 || status >= 500;

// The header names pi-ai redacts in its request dumps (utils/http-inspector.ts).
const credentialHeader = /key|token|secret|auth|credential|cookie/iu;
const scheme = /^(?:bearer|basic|token)\s+/iu;

const secretsIn = (input: string | URL | Request, init: RequestInit | undefined) => {
  const headers = new Headers(input instanceof Request ? input.headers : undefined);
  new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
  const found: Array<string> = [];
  headers.forEach((value, name) => {
    if (credentialHeader.test(name))
      for (const secret of [value, value.replace(scheme, "")])
        if (secret.length >= 8) found.push(secret);
  });
  return found;
};

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const parsed = (data: string): unknown => {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

// A refused replay of encrypted reasoning is no failure: pi-ai sends the request again without it.
type InBand =
  | { readonly _tag: "Failed"; readonly message: string }
  | { readonly _tag: "Corrected" };

const inBandOf = (event: unknown): InBand | undefined => {
  if (typeof event !== "object" || event === null) return undefined;
  const type = "type" in event ? event.type : undefined;
  if (type !== "error" && type !== "response.failed" && type !== "response.error") return undefined;
  const response = "response" in event ? event.response : undefined;
  const error =
    "error" in event
      ? event.error
      : typeof response === "object" && response !== null && "error" in response
        ? response.error
        : undefined;
  if (isOpenAIResponsesRefusedEncryptedReasoningError(error)) return { _tag: "Corrected" };
  const found =
    typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
  return { _tag: "Failed", message: typeof found === "string" ? found : String(type) };
};

// pi-ai sends a request again after a transient failure in several places (its provider loops, its
// HTTP helpers, its network retries), and none takes an option to stop. The caller owns retries, so
// once a provider call has seen a transient failure, this guard refuses every later request of that
// call. A transient failure is a transient status, a broken connection, a reply it cannot read, or
// a request pi-ai sends again to the same path after a 2xx reply: pi-ai does that only when it
// found the reply failed, in whatever wire format. It marks a transient status with x-should-retry:
// false, so pi-ai fails at once and still classifies the failure itself. A definite refusal (any
// other status, or a refused replay of encrypted reasoning) lets pi-ai send a corrected request:
// after a 401, the same request with a renewed or another key. A definite refusal that pi-ai
// announces through onProviderRetry is not corrected but waited out, and the guard ends the call at
// the announcement: its first failure is the call's rejection. The first failure, with its wait, is
// the call's failure.
export const retryGuard = (base: Fetch, interrupt: AbortSignal): RetryGuard => {
  const own = new AbortController();
  let host = "the model endpoint";
  let seen: TransientFailure | undefined;
  let stopped = false;
  let inBand: string | undefined;
  let refused: { readonly status: number } | undefined;
  let declined: { message: string; status: number } | undefined;
  const answered = new Set<string>();
  const secrets = new Set<string>();
  const stop = (failure?: TransientFailure) => {
    seen ??= failure;
    stopped = true;
    own.abort();
  };
  const refuse = (failure?: TransientFailure): never => {
    stop(failure);
    throw new DOMException(
      "pico/pi-providers sends no request after a transient failure",
      "AbortError",
    );
  };

  // Only a failed read breaks the connection: pi-ai may stop reading a reply after its last
  // event, and the stream then refuses the chunk this pull still holds.
  const watched = (body: ReadableStream<Uint8Array>, from: string) => {
    const reader = body.getReader();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (!interrupt.aborted && !stopped)
            stop({
              message: `the connection to ${from} closed before the reply ended: ${reason(error)}`,
            });
          return controller.error(error);
        }
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      cancel: (cause) => reader.cancel(cause),
    });
  };

  const fetch: Fetch = async (input, init) => {
    for (const secret of secretsIn(input, init)) secrets.add(secret);
    if (seen !== undefined) return refuse();
    const target = new URL(input instanceof Request ? input.url : input);
    const request = `${init?.method ?? (input instanceof Request ? input.method : "GET")} ${target.pathname}`;
    if (answered.has(request))
      return refuse({
        message:
          inBand === undefined
            ? `the reply from ${host} failed before it was complete`
            : `the reply from ${host} failed: ${inBand}`,
      });
    host = target.host;
    const from = host;
    let response: Response;
    try {
      response = await base(input, init);
    } catch (error) {
      if (!interrupt.aborted) stop({ message: `cannot reach ${from}: ${reason(error)}` });
      throw error;
    }
    if (transientStatus(response.status)) {
      const text = (await response.text().catch(() => "")).trim();
      const after = getRetryAfterMsFromHeaders(response.headers);
      seen ??= {
        message: `${from} answered ${response.status}${text === "" ? "" : `: ${text}`}`,
        status: response.status,
        ...(after === undefined ? {} : { after }),
      };
      const headers = new Headers(response.headers);
      for (const name of ["content-encoding", "content-length", ...waitHeaders])
        headers.delete(name);
      headers.set("x-should-retry", "false");
      return new Response(text, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    refused = response.ok ? undefined : { status: response.status };
    if (!response.ok) {
      answered.clear();
      return response;
    }
    answered.add(request);
    inBand = undefined;
    if (response.body === null) return response;
    return new Response(watched(response.body, from), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  return {
    fetch,
    signal: AbortSignal.any([interrupt, own.signal]),
    onProviderRetry: ({ status, reason: why }) => {
      if (!refused || seen !== undefined) return;
      declined = {
        message: `${host} answered ${status ?? refused.status}${why === undefined ? "" : `: ${why}`}`,
        status: status ?? refused.status,
      };
      stop();
    },
    declined: () => declined,
    onSseEvent: ({ data, comment }) => {
      if (comment !== undefined || data === "[DONE]") return;
      const event = parsed(data);
      if (event === undefined) return stop({ message: `the reply from ${host} could not be read` });
      const found = inBandOf(event);
      if (found?._tag === "Corrected") answered.clear();
      else if (found !== undefined) inBand ??= found.message;
    },
    failure: () => seen,
    stopped: () => stopped,
    secrets: () => [...secrets],
  };
};
