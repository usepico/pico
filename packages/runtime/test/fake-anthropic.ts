// A local server in place of Anthropic's Messages endpoint, which answers every request with the
// server-sent events of one text reply, and an omp auth file with an API key for it, so pico/models'
// own request code runs in the daemon and nothing leaves the machine.
import * as Effect from "effect/Effect";
import { finished } from "./runtime-process.ts";

const models = `${import.meta.dirname}/../../../plugins/models`;

const sse = (events: ReadonlyArray<readonly [string, unknown]>): string =>
  events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

const message = {
  id: "msg_fake",
  type: "message",
  role: "assistant",
  model: "fake",
  content: [],
  stop_reason: null,
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 1 },
};

const textReply = (text: string) =>
  sse([
    ["message_start", { type: "message_start", message }],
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

// Answers at the base URL that ANTHROPIC_BASE_URL points pi-ai at and keeps each request's JSON body;
// the server stops with the scope.
export const fakeAnthropic = (text: string) => {
  const bodies: Array<unknown> = [];
  return Effect.map(
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: async (request) => {
            bodies.push(await request.json());
            return new Response(textReply(text), {
              headers: { "content-type": "text/event-stream" },
            });
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    ),
    (server) => ({ url: `http://127.0.0.1:${server.port}`, bodies }),
  );
};

// Writes the API key the way omp does, with the pi-ai that pico/models depends on, in a bun process
// whose working directory is plugins/models, since the runtime's own packages do not depend on pi-ai.
export const authFile = (file: string, key: string) =>
  Effect.flatMap(
    finished({
      runtime: [process.execPath, "-e"],
      args: [
        `import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
const auth = await AuthStorage.create(${JSON.stringify(file)}, { copilotBillingProbe: false });
await auth.credentials.set("anthropic", { type: "api_key", key: ${JSON.stringify(key)} });
auth.close();`,
      ],
      root: models,
      env: { HOME: file.slice(0, file.lastIndexOf("/")) },
    }),
    (run) =>
      run.code === 0
        ? Effect.succeed(file)
        : Effect.die(`writing ${file} exited ${run.code}: ${run.stderr}`),
  );

const toolCallReply = (id: string, name: string, input: unknown) =>
  sse([
    ["message_start", { type: "message_start", message }],
    [
      "content_block_start",
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id, name, input: {} },
      },
    ],
    [
      "content_block_delta",
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
      },
    ],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: "tool_use", stop_sequence: null },
        usage: { output_tokens: 5 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ]);

interface Block {
  readonly type?: string;
  readonly text?: string;
}

const lastUserText = (body: unknown) => {
  const messages = (body as { messages?: ReadonlyArray<{ role?: string; content?: unknown }> })
    .messages;
  const last = messages?.at(-1);
  if (last?.role !== "user") return undefined;
  if (typeof last.content === "string") return last.content;
  const blocks = Array.isArray(last.content) ? (last.content as ReadonlyArray<Block>) : [];
  if (blocks.some(({ type }) => type === "tool_result")) return undefined;
  return blocks.map(({ text = "" }) => text).join("");
};

// A model that calls bash with the command when the last message is a user's `run: <command>`, and
// answers "ok" to anything else, such as a tool result or a notice.
export const commandModel = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => {
      let calls = 0;
      return Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async (request) => {
          const raw = new Uint8Array(await request.arrayBuffer());
          const bytes =
            request.headers.get("content-encoding") === "gzip" ? Bun.gunzipSync(raw) : raw;
          const said = lastUserText(JSON.parse(new TextDecoder().decode(bytes)));
          const command = said?.match(/^run: (.*)$/su)?.[1];
          const body =
            command === undefined
              ? textReply("ok")
              : toolCallReply(`toolu_${++calls}`, "bash", { command });
          return new Response(body, { headers: { "content-type": "text/event-stream" } });
        },
      });
    }),
    (server) => Effect.promise(() => server.stop(true)),
  ),
  (server) => `http://127.0.0.1:${server.port}`,
);
