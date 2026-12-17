// A fetch double of Anthropic's Messages endpoint: it records each request body, which pi-ai gzips
// when it is large, and answers with the server-sent events of a scripted reply, so pi-ai's own
// request and parsing code runs.
export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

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
      [
        "content_block_start",
        {
          type: "content_block_start",
          index,
          content_block:
            block.type === "text"
              ? { type: "text", text: "" }
              : { type: "tool_use", id: block.id, name: block.name, input: {} },
        },
      ],
      [
        "content_block_delta",
        {
          type: "content_block_delta",
          index,
          delta:
            block.type === "text"
              ? { type: "text_delta", text: block.text }
              : { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
        },
      ],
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

export const said = (text: string): Block => ({ type: "text", text });

export const called = (id: string, name: string, input: unknown): Block => ({
  type: "call",
  id,
  name,
  input,
});

// An error status Anthropic answers instead of a reply, such as 529 when it is overloaded.
export interface Refusal {
  readonly status: number;
}

export type Reply = ReadonlyArray<Block> | Refusal;

export const overloaded: Refusal = { status: 529 };

// Each reply answers one request in turn; a request past the last reply waits until it is aborted.
export const fakeAnthropic = (replies: ReadonlyArray<Reply>) => {
  const bodies: Array<unknown> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input.toString(), init);
    const raw = new Uint8Array(await request.arrayBuffer());
    const bytes = request.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw;
    bodies.push(JSON.parse(new TextDecoder().decode(bytes)));
    const reply = replies[bodies.length - 1];
    if (reply !== undefined && "status" in reply)
      return Response.json(
        { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        { status: reply.status },
      );
    if (reply !== undefined)
      return new Response(events(reply), { headers: { "content-type": "text/event-stream" } });
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  };
  return { fetch, bodies };
};

const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

export const toolNamesIn = (body: unknown): ReadonlyArray<unknown> =>
  listOf(fieldOf(body, "tools")).map((tool) => fieldOf(tool, "name"));

export const toolSchemasIn = (body: unknown) =>
  listOf(fieldOf(body, "tools")).map((tool) => ({
    name: fieldOf(tool, "name"),
    input: fieldOf(tool, "input_schema"),
  }));

export const systemIn = (body: unknown): ReadonlyArray<unknown> =>
  listOf(fieldOf(body, "system")).map((part) => fieldOf(part, "text"));

// Each tool_result block the request sends, as its tool_use_id, text and is_error.
export const resultsIn = (body: unknown) =>
  listOf(fieldOf(body, "messages"))
    .flatMap((message) => listOf(fieldOf(message, "content")))
    .filter((block) => fieldOf(block, "type") === "tool_result")
    .map((block) => ({
      call: fieldOf(block, "tool_use_id"),
      text: listOf(fieldOf(block, "content"))
        .map((part) => fieldOf(part, "text"))
        .join(""),
      failed: fieldOf(block, "is_error") === true,
    }));
