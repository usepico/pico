// A fetch double of Anthropic's Messages endpoint: it records each request body, which pi-ai gzips
// when it is large, and answers with the server-sent events of a scripted reply, so pi-ai's own
// request and parsing code runs. A thinking block carries a fake signature.
export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const start = (block: Block) =>
  block.type === "text"
    ? { type: "text", text: "" }
    : block.type === "thinking"
      ? { type: "thinking", thinking: "" }
      : { type: "tool_use", id: block.id, name: block.name, input: {} };

const deltas = (block: Block): ReadonlyArray<unknown> =>
  block.type === "text"
    ? [{ type: "text_delta", text: block.text }]
    : block.type === "thinking"
      ? [
          { type: "thinking_delta", thinking: block.text },
          { type: "signature_delta", signature: "c2lnbmVk" },
        ]
      : [{ type: "input_json_delta", partial_json: JSON.stringify(block.input) }];

const events = (blocks: ReadonlyArray<Block>): string =>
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
    ...blocks.flatMap((block, index): ReadonlyArray<readonly [string, unknown]> => [
      ["content_block_start", { type: "content_block_start", index, content_block: start(block) }],
      ...deltas(block).map((delta): readonly [string, unknown] => [
        "content_block_delta",
        { type: "content_block_delta", index, delta },
      ]),
      ["content_block_stop", { type: "content_block_stop", index }],
    ]),
    [
      "message_delta",
      {
        type: "message_delta",
        delta: {
          stop_reason: blocks.some(({ type }) => type === "call") ? "tool_use" : "end_turn",
          stop_sequence: null,
        },
        usage: { output_tokens: 5 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);

export type Reply = ReadonlyArray<Block>;

// Each reply answers one request in turn; a request past the last reply waits until it is aborted.
export const fakeAnthropic = (replies: ReadonlyArray<Reply>) => {
  const bodies: Array<unknown> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input.toString(), init);
    const raw = new Uint8Array(await request.arrayBuffer());
    const bytes = request.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw;
    bodies.push(JSON.parse(new TextDecoder().decode(bytes)));
    const reply = replies[bodies.length - 1];
    if (reply !== undefined)
      return new Response(events(reply), { headers: { "content-type": "text/event-stream" } });
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  };
  return { fetch, bodies };
};
