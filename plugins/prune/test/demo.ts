// Runs pico/prune on a real kernel with the real pico/transcript, pico/loop and pico/models, whose
// requests a fetch double of Anthropic's endpoint answers, and prints what the endpoint received.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as References from "effect/References";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import { Actions } from "@usepico/kernel-api";
import { modelsPlugin } from "@usepico/models";
import { type Block, fakeAnthropic } from "@usepico/models/testing";
import {
  create,
  fable,
  input,
  interrupt,
  readAll,
  S1,
  send,
  tempDir,
  untilRunEnds,
  withSession,
  writeText,
} from "./prune.ts";

const said = (text: string): Block => ({ type: "text", text });
const thought = (text: string): Block => ({ type: "thinking", text });
const called = (id: string): Block => ({ type: "call", id, name: "lpstat", input: {} });

const authFile = (dir: string) =>
  Effect.promise(async () => {
    const file = `${dir}/agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("anthropic", { type: "api_key", key: "sk-ant-demo-0123456789" });
    auth.close();
    return file;
  });

const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;

const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);

const blockText = (block: unknown): string => {
  const type = field(block, "type");
  if (type === "text") return JSON.stringify(field(block, "text"));
  if (type === "thinking") return `thinking ${JSON.stringify(field(block, "thinking"))}`;
  if (type === "tool_use") return `tool_use ${String(field(block, "id"))}`;
  if (type === "tool_result")
    return `tool_result ${String(field(block, "tool_use_id"))} ${list(field(block, "content"))
      .map(blockText)
      .join(" ")}`;
  return JSON.stringify(block);
};

const messagesText = (title: string, body: unknown) =>
  [
    title,
    ...list(field(body, "messages")).map((message) => {
      const content = field(message, "content");
      const blocks =
        typeof content === "string" ? [{ type: "text", text: content }] : list(content);
      return `  ${String(field(message, "role"))}: ${blocks.map(blockText).join(" | ")}`;
    }),
  ].join("\n");

const main = Effect.gen(function* () {
  const dir = yield* tempDir;
  const fake = fakeAnthropic([
    [thought("先查打印队列"), called("c1")],
    [thought("队列空"), said("c1")],
    [called("c2")],
    [said("c3")],
    [said("c4")],
  ]);
  const models = {
    definition: modelsPlugin({ fetch: fake.fetch }),
    settings: { authFile: yield* authFile(dir) },
  };
  const { value } = yield* withSession(
    ({ index, held }) =>
      Effect.gen(function* () {
        yield* writeText(
          index,
          "- src/print.ts:12 — why does lpstat hang? cups is stopped\n- /etc/cups — where is the queue config? printers.conf\n- docs/printing.md — who owns the printer? IT\n",
        );
        yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
        yield* Actions.call(send, { session: S1, id: input(1), text: "U1 打印机打印不了" });
        yield* untilRunEnds(S1, 1);
        yield* Actions.call(send, { session: S1, id: input(2), text: "U2 查下墨盒" });
        yield* held("c2");
        yield* Actions.call(interrupt, { session: S1 });
        yield* untilRunEnds(S1, 2);
        yield* Actions.call(send, { session: S1, id: input(3), text: "U3 继续" });
        yield* untilRunEnds(S1, 3);
        yield* Actions.call(send, { session: S1, id: input(4), text: "U4 谢谢" });
        yield* untilRunEnds(S1, 4);
        return { index, entries: yield* readAll(S1) };
      }),
    { models },
    dir,
  );
  const out = (text: string) => Console.log(text.replaceAll(dir, "<tmp>"));
  yield* out(
    "R1 Done: U1, reply [thinking, call c1], tool-result c1, reply [thinking, text c1]\nR2 Interrupted: U2, reply [call c2], interrupted while c2 runs\n",
  );
  yield* out(messagesText("the endpoint's 4th request, R3's first (U3):", fake.bodies[3]));
  yield* out(
    `  R1's reply as sent: ${Formatter.formatJson(list(field(fake.bodies[3], "messages"))[1])}`,
  );
  yield* out(
    messagesText(
      "\nthe endpoint's 5th request, R4's first (U4), after R3 ended Done:",
      fake.bodies[4],
    ),
  );
  const systems = fake.bodies.map((body) =>
    Formatter.formatJson(list(field(body, "system")).map((part) => field(part, "text"))),
  );
  const system = list(field(fake.bodies[4], "system")).map((part) => field(part, "text"));
  yield* out(
    `\nthe ${fake.bodies.length} requests send ${new Set(systems).size} distinct system; its last part:\n${String(system.at(-1))}`,
  );
  yield* out(`\nthe transcript's entries: ${value.entries.map(({ kind }) => kind).join(", ")}`);
  yield* out(
    `inputs in the transcript: ${value.entries
      .filter(({ kind }) => kind === "input")
      .map(({ data }) => Formatter.formatJson(data))
      .join(", ")}`,
  );
}).pipe(Effect.scoped, Effect.provideService(References.MinimumLogLevel, "Warn"));

await Effect.runPromise(main);
