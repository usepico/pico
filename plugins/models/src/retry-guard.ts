import { isOpenAIResponsesRefusedEncryptedReasoningError } from "@oh-my-pi/pi-ai/providers/openai-shared";
import type { RawSseEvent } from "@oh-my-pi/pi-ai/types";

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RetryGuard {
  readonly fetch: Fetch;
  readonly signal: AbortSignal;
  readonly onSseEvent: (event: RawSseEvent) => void;
  readonly failure: () => string | undefined;
}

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
  // A refused replay of encrypted reasoning is no transient failure: pi-ai sends the request
  // again without it.
  if (isOpenAIResponsesRefusedEncryptedReasoningError(error)) return undefined;
  const found =
    typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
  return typeof found === "string" ? found : String(type);
};

// pi-ai resends a request after a transient failure in several places (its provider loops, its
// HTTP helpers, its network retries), and none takes an option to stop. Core owns retries, so
// within one provider call this guard lets no request follow a transient failure: it marks a
// transient status with x-should-retry: false, which pi-ai honors and still classifies itself,
// and it ends the call at once on a broken connection or a reply that fails mid-stream.
export const retryGuard = (base: Fetch, interrupt: AbortSignal): RetryGuard => {
  const own = new AbortController();
  let host = "the model endpoint";
  let failure: string | undefined;
  const stop = (message: string) => {
    failure ??= message;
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
          stop(`the connection to ${from} closed before the reply ended: ${reason(error)}`);
          return controller.error(error);
        }
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      cancel: (cause) => reader.cancel(cause),
    });
  };

  const fetch: Fetch = async (input, init) => {
    host = hostOf(input);
    const from = host;
    let response: Response;
    try {
      response = await base(input, init);
    } catch (error) {
      stop(`cannot reach ${from}: ${reason(error)}`);
      throw error;
    }
    const headers = new Headers(response.headers);
    if (transientStatus(response.status)) headers.set("x-should-retry", "false");
    const body =
      response.ok && response.body !== null ? watched(response.body, from) : response.body;
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  return {
    fetch,
    signal: AbortSignal.any([interrupt, own.signal]),
    onSseEvent: ({ data }) => {
      if (data === "[DONE]") return;
      const event = parsed(data);
      if (event === undefined) return stop(`the reply from ${host} could not be read`);
      const error = errorText(event);
      if (error !== undefined) stop(`the reply from ${host} failed: ${error}`);
    },
    failure: () => failure,
  };
};
