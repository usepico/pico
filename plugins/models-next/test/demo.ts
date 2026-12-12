// Runs pico/models on a real kernel against the fake model server and prints each call.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import type { Message, ModelRef } from "@pico/plugin-models-next/api";
import { ToolName } from "@pico/plugin-models-next/api";
import { fakeModel, reply, status } from "./fake-model.ts";
import { authFile, type ReplyInput, startModels, tempDir } from "./models.ts";

const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5", effort: "high" };
const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };
const addTodo = {
  name: ToolName.make("acme_todo_add"),
  description: "Add a todo",
  input: { type: "object", properties: { title: { type: "string" } } },
};
const user = (text: string): Message => ({ role: "user", parts: [{ type: "text", text }] });

const main = Effect.gen(function* () {
  const fake = yield* fakeModel;
  const file = yield* authFile(yield* tempDir, {
    anthropic: "sk-ant-demo-0123456789",
    openai: "sk-demo-0123456789",
  });
  const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
  const call = (title: string, input: ReplyInput) =>
    Effect.gen(function* () {
      const before = fake.seen.length;
      const shown = {
        ...input,
        messages: input.messages.map((message) =>
          message.role === "assistant" && message.native !== undefined
            ? { ...message, native: "…" }
            : message,
        ),
      };
      yield* Console.log(`\n# ${title}\npico/models/reply ${Formatter.format(shown)}`);
      const answer = yield* Effect.result(models.reply(input));
      const output =
        answer._tag === "Failure"
          ? `ActionFailed ${answer.failure.reason._tag}: ${answer.failure.message}`
          : Formatter.format(
              answer.success._tag === "Reply" && answer.success.native !== undefined
                ? { ...answer.success, native: "…" }
                : answer.success,
            );
      yield* Console.log(`  → ${output}`);
      yield* Console.log(`  requests the fake model server saw: ${fake.seen.length - before}`);
      return answer;
    });
  const bodyOf = (index: number) => fake.seen.at(index)?.body as Record<string, unknown>;

  fake.answer([reply([{ type: "text", text: "先看一下电源" }])]);
  yield* call("a text reply", { model: fable, messages: [user("打印机打印不了")] });

  fake.answer([
    reply([{ type: "call", id: "call_1", name: "acme_todo_add", input: { title: "买墨盒" } }]),
    reply([{ type: "text", text: "加好了" }]),
  ]);
  const first = yield* call("a reply that calls the tool acme_todo_add", {
    model: fable,
    tools: [addTodo],
    messages: [user("记一下买墨盒")],
  });
  yield* Console.log(`  tools in the request: ${Formatter.format(bodyOf(-1).tools)}`);
  if (first._tag !== "Success" || first.success._tag !== "Reply") return;
  const [part] = first.success.content;
  if (part?.type !== "call") return;
  yield* call("the follow-up request carries the call and its result", {
    model: fable,
    tools: [addTodo],
    messages: [
      user("记一下买墨盒"),
      {
        role: "assistant",
        model: fable,
        parts: first.success.content,
        ...(first.success.native === undefined ? {} : { native: first.success.native }),
      },
      { role: "result", call: part.id, failed: false, parts: [{ type: "text", text: "ok" }] },
    ],
  });
  yield* Console.log(`  messages in the request: ${Formatter.format(bodyOf(-1).messages)}`);

  fake.answer([status(429, { "retry-after": "2" }), reply([{ type: "text", text: "late" }])]);
  yield* call("a 429 with retry-after 2: Transient, sent once, never again", {
    model: fable,
    messages: [user("Hi.")],
  });

  yield* call("a tool name with slashes: invalid, nothing sent", {
    model: fable,
    tools: [{ ...addTodo, name: "acme/todo/add" as ToolName }],
    messages: [user("Hi.")],
  });

  yield* call("a model the catalog lacks: invalid, nothing sent", {
    model: { provider: "nope", model: "xx" },
    messages: [user("Hi.")],
  });

  fake.answer([reply([{ type: "text", text: "Hello." }])]);
  yield* call("cacheKey reaches OpenAI as prompt_cache_key", {
    model: gpt5,
    messages: [user("Hi.")],
    cacheKey: "01KDVDNA006WS0A7AS7VS1T4TR",
  });
  yield* Console.log(`  prompt_cache_key in the request: ${String(bodyOf(-1).prompt_cache_key)}`);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
