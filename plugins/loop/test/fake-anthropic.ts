// A fetch double of Anthropic's Messages endpoint: it records each request and answers with the
// server-sent events of a text reply, so pi-ai's own request and parsing code runs.
export interface Seen {
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
}

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const textEvents = (text: string): string =>
  sse([
    [
      "message_start",
      {
        type: "message_start",
        message: {
          id: "msg_fake",
          type: "message",
          role: "assistant",
          model: "fake",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 1 },
        },
      },
    ],
    [
      "content_block_start",
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ],
    [
      "content_block_delta",
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    ],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 5 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);

// Each reply answers one request in turn; a request past the last reply waits until it is aborted.
export const fakeAnthropic = (replies: ReadonlyArray<string>) => {
  const seen: Array<Seen> = [];
  const waiting: Array<() => void> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input.toString(), init);
    const body: unknown = await request.json().catch(() => undefined);
    seen.push({ url: request.url, headers: request.headers, body });
    for (const wake of waiting.splice(0)) wake();
    const text = replies[seen.length - 1];
    if (text !== undefined)
      return new Response(textEvents(text), { headers: { "content-type": "text/event-stream" } });
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  };
  const requested = (count: number): Promise<void> =>
    seen.length >= count
      ? Promise.resolve()
      : new Promise((resolve) => waiting.push(() => void requested(count).then(resolve)));
  return { fetch, seen, requested };
};
