// A double of Anthropic's Messages endpoint: it records each request, whose body pi-ai gzips when it
// is large, and answers with the server-sent events of a scripted reply, so pi-ai's own request and
// parsing code runs. Pass its fetch to piProvidersPlugin, or serve it for a daemon in another process.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import { seedSettings, settingsMount } from "@usepico/settings/testing";
import { piProvidersPlugin } from "../index.ts";

export type Block =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "thinking"; readonly text: string; readonly signature: string }
  | { readonly type: "call"; readonly id: string; readonly name: string; readonly input: unknown };

export const said = (text: string): Block => ({ type: "text", text });

export const called = (id: string, name: string, input: unknown): Block => ({
  type: "call",
  id,
  name,
  input,
});

// The status Anthropic answers instead of a reply when it is overloaded.
export const overloaded = { status: 529 } as const;

export type Reply = ReadonlyArray<Block> | typeof overloaded;

// A list answers one request with each reply in turn, and a request past the last reply waits until
// it is aborted; a function answers every request from its body and its index.
type Script = ReadonlyArray<Reply> | ((body: unknown, at: number) => Reply);

interface Seen {
  readonly headers: Headers;
  readonly body: unknown;
}

export const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cacheWriteHour?: number;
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
            ...(usage.cacheWriteHour === undefined
              ? {}
              : {
                  cache_creation: {
                    ephemeral_5m_input_tokens: usage.cacheWrite - usage.cacheWriteHour,
                    ephemeral_1h_input_tokens: usage.cacheWriteHour,
                  },
                }),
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

// Whether a request asks pico/titles for the title of a session, by the start of a system text.
export const asksTitle = (body: unknown) => {
  if (typeof body !== "object" || body === null || !("system" in body)) return false;
  const texts = Array.isArray(body.system) ? body.system : [body.system];
  return texts.some((part) => {
    const text = typeof part === "string" ? part : (part as { text?: unknown } | null)?.text;
    return typeof text === "string" && text.startsWith("You write the title of a conversation");
  });
};

// A request that asks for a title is no request of the script: it goes to titleRequests, and the fake
// answers it with titles, else with no text, so that a session a client sent keeps its first line and
// the script's indexes count only the requests of the session.
export const fakeAnthropic = (
  script: Script,
  options: {
    readonly titles?: (body: unknown) => Reply;
    readonly usage?: (body: unknown) => Usage | undefined;
  } = {},
) => {
  const requests: Array<Seen> = [];
  const titleRequests: Array<Seen> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input.toString(), init);
    const raw = new Uint8Array(await request.arrayBuffer());
    const bytes = request.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw;
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const titled = asksTitle(body);
    const at = (titled ? titleRequests : requests).push({ headers: request.headers, body }) - 1;
    const reply = titled
      ? (options.titles?.(body) ?? [said("")])
      : typeof script === "function"
        ? script(body, at)
        : script[at];
    if (reply !== undefined && "status" in reply)
      return Response.json(
        { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
        { status: reply.status },
      );
    if (reply !== undefined)
      return new Response(anthropicEvents(reply, titled ? undefined : options.usage?.(body)), {
        headers: { "content-type": "text/event-stream" },
      });
    const { signal } = request;
    return new Promise((_, reject) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  };
  return {
    fetch,
    requests,
    titleRequests,
    get bodies() {
      return requests.map(({ body }) => body);
    },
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

const ImageSource = Schema.Struct({
  type: Schema.Literal("base64"),
  media_type: Schema.String,
  data: Schema.Uint8ArrayFromBase64,
});

// Each image the request sends in a tool_result block, as the block's tool_use_id and the image's
// media type, bytes and their sha256.
export const imagesIn = (body: unknown) =>
  listOf(fieldOf(body, "messages"))
    .flatMap((message) => listOf(fieldOf(message, "content")))
    .filter((block) => fieldOf(block, "type") === "tool_result")
    .flatMap((block) =>
      listOf(fieldOf(block, "content"))
        .filter((part) => fieldOf(part, "type") === "image")
        .map((part) => {
          const { media_type, data } = Schema.decodeUnknownSync(ImageSource)(
            fieldOf(part, "source"),
          );
          return {
            call: fieldOf(block, "tool_use_id"),
            mime: media_type,
            data,
            hash: new Bun.CryptoHasher("sha256").update(data).digest("hex"),
          };
        }),
    );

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

// Writes an API key the way omp does, so pico/pi-providers reads it from its authFile.
export const authFile = (file: string, key: string, provider = "anthropic") =>
  Effect.promise(async () => {
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set(provider, { type: "api_key", key });
    auth.close();
    return file;
  });

// pico/pi-providers, whose requests the fake answers, with an Anthropic API key in dir/agent.db, mounted
// with the pico/settings that gives it that file, for a kernel whose directory is dir.
export const anthropicPiProviders = (fake: ReturnType<typeof fakeAnthropic>, dir: string) =>
  Effect.gen(function* () {
    const file = yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789");
    yield* seedSettings(`${dir}/settings`, { "pico/pi-providers/authFile": file });
    const definition = piProvidersPlugin({ fetch: fake.fetch });
    return { definition, mounts: [settingsMount, ["pi-providers", definition]] as const };
  });
