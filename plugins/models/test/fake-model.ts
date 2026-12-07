// An HTTP double of the model endpoints pi-ai calls: Anthropic Messages and OpenAI Responses,
// answered with scripted server-sent events, so pi-ai's own request and parsing code runs.
import * as Effect from "effect/Effect";
import { GetUserJwtResponseSchema } from "@oh-my-pi/pi-catalog/discovery/devin-proto";
import { create, toBinary } from "@oh-my-pi/pi-catalog/discovery/protobuf";

export interface Seen {
  readonly path: string;
  readonly headers: Headers;
  readonly body: unknown;
}

export type Answer = (request: Request) => Response | Promise<Response>;

const encoder = new TextEncoder();

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

export const stream = (text: string): Response =>
  new Response(text, { headers: { "content-type": "text/event-stream" } });

export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string; readonly signature: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

const usage0: Usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 };

export const anthropicEvents = (blocks: ReadonlyArray<Block>, usage: Usage = usage0): string =>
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
            input_tokens: usage.input,
            output_tokens: 1,
            cache_read_input_tokens: usage.cacheRead,
            cache_creation_input_tokens: usage.cacheWrite,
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
        usage: { output_tokens: usage.output },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);

export const openaiEvents = (blocks: ReadonlyArray<Block>, usage: Usage = usage0): string => {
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
        ? {
            type: "reasoning",
            id: `rs_${index}`,
            summary: [{ type: "summary_text", text: block.text }],
            encrypted_content: block.signature,
          }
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
            input_tokens: usage.input + usage.cacheRead,
            output_tokens: usage.output,
            total_tokens: usage.input + usage.cacheRead + usage.output,
            input_tokens_details: { cached_tokens: usage.cacheRead },
            output_tokens_details: { reasoning_tokens: 0 },
          },
        },
      },
    ],
  ]);
};

export const reply =
  (blocks: ReadonlyArray<Block>, usage?: Usage): Answer =>
  (request) =>
    stream(
      new URL(request.url).pathname.endsWith("/responses")
        ? openaiEvents(blocks, usage)
        : anthropicEvents(blocks, usage),
    );

export const status =
  (code: number, headers: Record<string, string> = {}, body?: string): Answer =>
  () =>
    new Response(body ?? JSON.stringify({ error: { type: "api_error", message: "boom" } }), {
      status: code,
      headers: { "content-type": "application/json", ...headers },
    });

// A raw socket answers the request with a reply's head and first event, then closes, so the
// connection breaks after the response has started.
export const droppingServer = Effect.acquireRelease(
  Effect.sync(() => {
    const seen: Array<string> = [];
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data) {
          const request = new TextDecoder().decode(data);
          const path = request.split(" ")[1] ?? "";
          if (seen.length > 0 && !request.startsWith("POST")) return;
          seen.push(path);
          const first = path.endsWith("/responses")
            ? sse([
                [
                  "response.created",
                  {
                    type: "response.created",
                    response: { id: "resp_fake", status: "in_progress", output: [] },
                  },
                ],
              ])
            : `${anthropicEvents([]).split("\n\n")[0] ?? ""}\n\n`;
          const chunk = encoder.encode(first);
          socket.write(
            `HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n${chunk.length.toString(16)}\r\n${first}\r\n`,
          );
          socket.end();
        },
      },
    });
    return { server, url: `http://127.0.0.1:${server.port}`, seen };
  }),
  ({ server }) => Effect.sync(() => server.stop(true)),
).pipe(Effect.map(({ url, seen }) => ({ url, seen: seen as ReadonlyArray<string> })));

export const failsMidReply: Answer = (request) =>
  stream(
    new URL(request.url).pathname.endsWith("/responses")
      ? sse([
          [
            "response.created",
            {
              type: "response.created",
              response: { id: "resp_fake", status: "in_progress", output: [] },
            },
          ],
          [
            "response.failed",
            {
              type: "response.failed",
              response: {
                id: "resp_fake",
                status: "failed",
                error: { code: "server_error", message: "Overloaded" },
              },
            },
          ],
        ])
      : `${anthropicEvents([]).split("\n\n")[0] ?? ""}\n\n${sse([["error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]])}`,
  );

const failedReply =
  (anthropic: unknown, openai: unknown): Answer =>
  (request) =>
    stream(
      new URL(request.url).pathname.endsWith("/responses")
        ? sse([
            [
              "response.created",
              {
                type: "response.created",
                response: { id: "resp_fake", status: "in_progress", output: [] },
              },
            ],
            [
              "response.failed",
              {
                type: "response.failed",
                response: { id: "resp_fake", status: "failed", error: openai },
              },
            ],
          ])
        : `${anthropicEvents([]).split("\n\n")[0] ?? ""}\n\n${sse([["error", { type: "error", error: anthropic }]])}`,
    );

export const failsMidReplyForGood: Answer = failedReply(
  { type: "invalid_request_error", message: "The request was refused" },
  { code: "invalid_prompt", message: "The prompt was refused" },
);

// The reply's events, on a connection the server keeps open after the last one.
export const openAfter =
  (blocks: ReadonlyArray<Block>): Answer =>
  (request) => {
    const text = new URL(request.url).pathname.endsWith("/responses")
      ? openaiEvents(blocks)
      : anthropicEvents(blocks);
    return new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(encoder.encode(text)),
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  };

export const refusesEncryptedReasoning: Answer = () =>
  stream(
    sse([
      [
        "response.created",
        {
          type: "response.created",
          response: { id: "resp_fake", status: "in_progress", output: [] },
        },
      ],
      [
        "response.failed",
        {
          type: "response.failed",
          response: {
            id: "resp_fake",
            status: "failed",
            error: {
              code: "invalid_encrypted_content",
              message: "The encrypted content could not be verified.",
            },
          },
        },
      ],
    ]),
  );

export const malformed: Answer = () => stream("event: message_start\ndata: {not json\n\n");

export const empty: Answer = () => stream("");

// Devin's endpoint answers its login request with a JWT that pi-ai sends with each chat request.
export const devin =
  (userJwt: string, chat: Answer): Answer =>
  (request) =>
    new URL(request.url).pathname.endsWith("/GetUserJwt")
      ? new Response(
          toBinary(GetUserJwtResponseSchema, create(GetUserJwtResponseSchema, { userJwt })),
          {
            headers: { "content-type": "application/proto" },
          },
        )
      : chat(request);

// Ollama's chat endpoint answers newline-delimited JSON objects.
export const ndjson =
  (...lines: ReadonlyArray<unknown>): Answer =>
  () =>
    new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(""), {
      headers: { "content-type": "application/x-ndjson" },
    });

export const hang: Answer = () =>
  new Response(new ReadableStream({ start: () => {} }), {
    headers: { "content-type": "text/event-stream" },
  });

export const deadUrl = Effect.sync(() => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const url = `http://127.0.0.1:${server.port}`;
  void server.stop(true);
  return url;
});

export interface FakeModel {
  readonly url: string;
  readonly seen: ReadonlyArray<Seen>;
  readonly received: Promise<void>;
  readonly closed: Promise<void>;
  readonly answer: (answers: ReadonlyArray<Answer>) => void;
}

export const fakeModel = Effect.acquireRelease(
  Effect.sync(() => {
    const seen: Seen[] = [];
    let answers: ReadonlyArray<Answer> = [];
    let from = 0;
    let onClose: () => void = () => {};
    let onReceive: () => void = () => {};
    const received = new Promise<void>((resolve) => {
      onReceive = resolve;
    });
    const closed = new Promise<void>((resolve) => {
      onClose = resolve;
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body: unknown = await request
          .clone()
          .json()
          .catch(() => undefined);
        seen.push({ path: new URL(request.url).pathname, headers: request.headers, body });
        request.signal.addEventListener("abort", () => onClose());
        onReceive();
        const next = answers[seen.length - 1 - from] ?? answers.at(-1);
        return next === undefined
          ? new Response("no answer scripted", { status: 599 })
          : next(request);
      },
    });
    const fake: FakeModel = {
      url: `http://127.0.0.1:${server.port}`,
      seen,
      received,
      closed,
      answer: (next) => {
        answers = next;
        from = seen.length;
      },
    };
    return { server, fake };
  }),
  ({ server }) => Effect.promise(() => server.stop(true)),
).pipe(Effect.map(({ fake }) => fake));

export const redirectTo =
  (url: string, sent: Array<string> = []) =>
  (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const target = new URL(input instanceof Request ? input.url : input);
    sent.push(target.pathname);
    return Bun.fetch(`${url}${target.pathname}${target.search}`, init);
  };
