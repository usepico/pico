import { isOpenAIResponsesRefusedEncryptedReasoningError } from "@oh-my-pi/pi-ai/providers/openai-shared";
import type { RawSseEvent } from "@oh-my-pi/pi-ai/types";
import { getRetryAfterMsFromHeaders } from "@oh-my-pi/pi-ai/utils/retry-after";

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TransientFailure {
  readonly message: string;
  readonly status?: number;
  readonly after?: number;
}

export interface RetryGuard {
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
  readonly onSseEvent: (event: RawSseEvent) => void;
  readonly failure: () => TransientFailure | undefined;
  readonly stopped: () => boolean;
}

// The headers pi-ai reads a wait from. A part of pi-ai that resends anyway would sleep that long
// before the guard can refuse; the guard keeps the wait for core instead.
const waitHeaders = ["retry-after", "retry-after-ms", "x-ratelimit-reset", "x-ratelimit-reset-ms"];

const transientStatus = (status: number): boolean =>
  status === 408 || status === 409 || status === 429 || status >= 500;

const hostOf = (input: string | URL | Request): string =>
  new URL(input instanceof Request ? input.url : input).host;

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const parsed = (data: string): unknown => {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

const errorText = (event: unknown): string | undefined => {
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
  // A refused replay of encrypted reasoning is no failure: pi-ai sends the request again without it.
  if (isOpenAIResponsesRefusedEncryptedReasoningError(error)) return undefined;
  const found =
    typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
  return typeof found === "string" ? found : String(type);
};

// pi-ai sends a request again after a transient failure in several places (its provider loops, its
// HTTP helpers, its network retries), and none takes an option to stop. Core owns retries, so once
// a provider call has seen a transient failure, this guard refuses every later request of that
// call. It marks a transient status with x-should-retry: false, which most of pi-ai honors while
// it still classifies the failure itself, and it ends the call at once on a broken connection or a
// reply it cannot read. The first failure, with its wait, is the call's failure.
export const retryGuard = (base: Fetch, interrupt: AbortSignal): RetryGuard => {
  const own = new AbortController();
  let host = "the model endpoint";
  let seen: TransientFailure | undefined;
  let stopped = false;
  const stop = (failure?: TransientFailure) => {
    seen ??= failure;
    stopped = true;
    own.abort();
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
    if (seen !== undefined) {
      stop();
      throw new DOMException(
        "pico/models sends no request after a transient failure",
        "AbortError",
      );
    }
    host = hostOf(input);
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
    if (!response.ok || response.body === null) return response;
    return new Response(watched(response.body, from), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  return {
    fetch,
    signal: AbortSignal.any([interrupt, own.signal]),
    onSseEvent: ({ data }) => {
      if (data === "[DONE]") return;
      const event = parsed(data);
      if (event === undefined) return stop({ message: `the reply from ${host} could not be read` });
      const error = errorText(event);
      if (error !== undefined) seen ??= { message: `the reply from ${host} failed: ${error}` };
    },
    failure: () => seen,
    stopped: () => stopped,
  };
};
