// An HTTP double of the model endpoints pi-ai calls, Anthropic Messages and OpenAI Responses,
// answering each request with the next scripted reply as server-sent events.
import * as Effect from "effect/Effect";

export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string; readonly signature: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

export interface Seen {
  readonly path: string;
  readonly body: unknown;
}

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const anthropic = (blocks: ReadonlyArray<Block>): string =>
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
          usage: {
            input_tokens: 10,
            output_tokens: 1,
            cache_read_input_tokens: 90,
            cache_creation_input_tokens: 5,
          },
        },
      },
    ],
    ...blocks.flatMap((block, index): ReadonlyArray<readonly [string, unknown]> => {
      const start =
        block.type === "text"
          ? { type: "text", text: "" }
          : block.type === "thinking"
            ? { type: "thinking", thinking: "", signature: "" }
            : { type: "tool_use", id: block.id, name: block.name, input: {} };
      const deltas =
        block.type === "text"
          ? [{ type: "text_delta", text: block.text }]
          : block.type === "thinking"
            ? [
                { type: "thinking_delta", thinking: block.text },
                { type: "signature_delta", signature: block.signature },
              ]
            : [{ type: "input_json_delta", partial_json: JSON.stringify(block.input) }];
      return [
        ["content_block_start", { type: "content_block_start", index, content_block: start }],
        ...deltas.map(
          (delta) =>
            ["content_block_delta", { type: "content_block_delta", index, delta }] as const,
        ),
        ["content_block_stop", { type: "content_block_stop", index }],
      ];
    }),
    [
      "message_delta",
      {
        type: "message_delta",
        delta: {
          stop_reason: blocks.some((block) => block.type === "call") ? "tool_use" : "end_turn",
          stop_sequence: null,
        },
        usage: { output_tokens: 7 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);

const openai = (blocks: ReadonlyArray<Block>): string => {
  const items = blocks.map((block, index) =>
    block.type === "text"
      ? {
          type: "message",
          id: `msg_${index}`,
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: block.text, annotations: [] }],
        }
      : block.type === "thinking"
        ? { type: "reasoning", id: `rs_${index}`, summary: [], encrypted_content: block.signature }
        : {
            type: "function_call",
            id: `fc_${index}`,
            call_id: block.id,
            name: block.name,
            arguments: JSON.stringify(block.input),
            status: "completed",
          },
  );
  const response = { id: "resp_fake", object: "response", model: "fake", output: [] };
  return sse([
    [
      "response.created",
      { type: "response.created", response: { ...response, status: "in_progress" } },
    ],
    ...items.flatMap((item, index): ReadonlyArray<readonly [string, unknown]> => [
      [
        "response.output_item.added",
        { type: "response.output_item.added", output_index: index, item },
      ],
      [
        "response.output_item.done",
        { type: "response.output_item.done", output_index: index, item },
      ],
    ]),
    [
      "response.completed",
      {
        type: "response.completed",
        response: {
          ...response,
          status: "completed",
          output: items,
          usage: {
            input_tokens: 100,
            output_tokens: 7,
            total_tokens: 107,
            input_tokens_details: { cached_tokens: 90 },
            output_tokens_details: { reasoning_tokens: 0 },
          },
        },
      },
    ],
  ]);
};

export type Answer = ReadonlyArray<Block> | { readonly status: number; readonly body: string };

export interface FakeModel {
  readonly url: string;
  readonly seen: ReadonlyArray<Seen>;
  readonly answer: (answers: ReadonlyArray<Answer>) => void;
}

export const fakeModel = Effect.acquireRelease(
  Effect.sync(() => {
    const seen: Seen[] = [];
    let answers: ReadonlyArray<Answer> = [];
    let from = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        seen.push({ path, body: await request.json().catch(() => undefined) });
        const next = answers[seen.length - 1 - from] ?? answers.at(-1) ?? [];
        if ("status" in next)
          return new Response(next.body, {
            status: next.status,
            headers: { "content-type": "application/json" },
          });
        return new Response(path.endsWith("/responses") ? openai(next) : anthropic(next), {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    const fake: FakeModel = {
      url: `http://127.0.0.1:${server.port}`,
      seen,
      answer: (next) => {
        answers = next;
        from = seen.length;
      },
    };
    return { server, fake };
  }),
  ({ server }) => Effect.promise(() => server.stop(true)),
).pipe(Effect.map(({ fake }) => fake));
