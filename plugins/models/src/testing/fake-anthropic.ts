// A double of Anthropic's Messages endpoint: it records each request, whose body pi-ai gzips when it
// is large, and answers with the server-sent events of a scripted reply, so pi-ai's own request and
// parsing code runs. Pass its fetch to modelsPlugin, or serve it for a daemon in another process.
import * as Effect from "effect/Effect";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";

export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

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

export const overloaded: Refusal = { status: 529 };

export type Reply = ReadonlyArray<Block> | Refusal;

// A list answers one request with each reply in turn, and a request past the last reply waits until
// it is aborted; a function answers every request from its body and its index.
export type Script = ReadonlyArray<Reply> | ((body: unknown, at: number) => Reply);

export interface Seen {
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
}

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

export const fakeAnthropic = (script: Script) => {
  const requests: Array<Seen> = [];
  const waiting: Array<() => void> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input.toString(), init);
    const raw = new Uint8Array(await request.arrayBuffer());
    const bytes = request.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw;
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const at = requests.push({ url: request.url, headers: request.headers, body }) - 1;
    for (const wake of waiting.splice(0)) wake();
    const reply = typeof script === "function" ? script(body, at) : script[at];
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
  const requested = (count: number): Promise<void> =>
    requests.length >= count
      ? Promise.resolve()
      : new Promise((resolve) => waiting.push(() => void requested(count).then(resolve)));
  return {
    fetch,
    requests,
    get bodies() {
      return requests.map(({ body }) => body);
    },
    requested,
  };
};

// Serves the fake at the base URL that ANTHROPIC_BASE_URL points pi-ai at; the server stops with the
// scope.
export const serve = ({ fetch }: ReturnType<typeof fakeAnthropic>) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => fetch(request) }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    ),
    (server) => `http://127.0.0.1:${server.port}`,
  );

const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

const listOf = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

// The text of each system part the request sends, in order.
export const systemIn = (body: unknown): ReadonlyArray<unknown> =>
  listOf(fieldOf(body, "system")).map((part) => fieldOf(part, "text"));

// The name of each tool the request sends, in order.
export const toolNamesIn = (body: unknown): ReadonlyArray<unknown> =>
  listOf(fieldOf(body, "tools")).map((tool) => fieldOf(tool, "name"));

export const toolSchemasIn = (body: unknown) =>
  listOf(fieldOf(body, "tools")).map((tool) => ({
    name: fieldOf(tool, "name"),
    description: fieldOf(tool, "description"),
    input: fieldOf(tool, "input_schema"),
  }));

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

const lastUserText = (body: unknown): string | undefined => {
  const last = listOf(fieldOf(body, "messages")).at(-1);
  if (fieldOf(last, "role") !== "user") return undefined;
  const content = fieldOf(last, "content");
  if (typeof content === "string") return content;
  const blocks = listOf(content);
  if (blocks.some((block) => fieldOf(block, "type") === "tool_result")) return undefined;
  return blocks
    .map((block) => fieldOf(block, "text"))
    .filter((text) => typeof text === "string")
    .join("");
};

// A model that calls bash with the command when the last message is a user's `run: <command>`, and
// answers "ok" to anything else, such as a tool result or a notice.
export const runCommands = (body: unknown, at: number): Reply => {
  const command = lastUserText(body)?.match(/^run: (.*)$/su)?.[1];
  return command === undefined ? [said("ok")] : [called(`toolu_${at + 1}`, "bash", { command })];
};

// Writes an API key the way omp does, so pico/models reads it from its authFile.
export const authFile = (file: string, key: string) =>
  Effect.promise(async () => {
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key });
    auth.close();
    return file;
  });
