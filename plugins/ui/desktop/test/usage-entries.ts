// The entries of the Usage panel's large tests, written as pico/loop stores them.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { TranscriptApi } from "@usepico/transcript/api";

export type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const model = { provider: "anthropic", model: "claude-fable-5" };
export const reply = (
  content: ReadonlyArray<Schema.Json>,
  usage: Record<string, number>,
  startedAt?: number,
): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content,
    stop: "end",
    usage,
    seen: 1,
    ...(startedAt === undefined ? {} : { startedAt }),
  },
});

// An entry made at the moment it is written, so that its start time is that long before the time pico stores.
export type Step = NewEntry | Effect.Effect<NewEntry>;
const took = (
  content: ReadonlyArray<Schema.Json>,
  usage: Record<string, number>,
  seconds: number,
): Step =>
  Effect.map(Clock.currentTimeMillis, (now) => reply(content, usage, now - seconds * 1000));

const call = (id: string): Schema.Json => ({
  type: "call",
  id,
  name: "bash",
  input: { command: "ls" },
});
export const text = (said: string): Schema.Json => ({ type: "text", text: said });
export const tokens = (input: number, cost?: number) => ({
  input,
  output: input * 2,
  cacheRead: input * 100,
  cacheWrite: input * 3,
  ...(cost === undefined ? {} : { cost }),
});

const used = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
  cost: 0.03,
});

// A question answered by a text and a call, a call alone and a final text, which took 10, 15 and 24
// seconds, then a second question whose reply has no stored cost and no start time.
export const entries: ReadonlyArray<Step> = [
  { kind: "model", key: "model", data: { model } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW002",
    data: { from: "pico/server", text: "fix login" },
  },
  { kind: "run-start", data: {} },
  took([text("First text"), call("c1")], used(1200, 52000, 3100, 640), 10),
  { kind: "tool-result", data: { call: "c1", failed: false, text: "ok" } },
  took([call("c2")], used(1400, 60000, 3300, 700), 15),
  { kind: "tool-result", data: { call: "c2", failed: false, text: "ok" } },
  took([text("Final text")], used(2000, 69000, 3400, 1010), 24),
  { kind: "run-end", data: { _tag: "Done" } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW003",
    data: { from: "pico/server", text: "and again" },
  },
  { kind: "run-start", data: {} },
  reply([text("Old text")], tokens(500)),
  { kind: "run-end", data: { _tag: "Done" } },
];

// Ten questions, each answered by one long text.
export const many: ReadonlyArray<NewEntry> = [
  { kind: "model", key: "model", data: { model } },
  ...Array.from({ length: 10 }, (_, at): ReadonlyArray<NewEntry> => [
    {
      kind: "input",
      key: `01KDVDNAZ9GMVY4WD7SY5WW${100 + at}`,
      data: { from: "pico/server", text: `question ${at}` },
    },
    { kind: "run-start", data: {} },
    reply([text(`Reply ${at}: ${"text ".repeat(90)}`)], tokens(100, 0.01)),
    { kind: "run-end", data: { _tag: "Done" } },
  ]).flat(),
];
