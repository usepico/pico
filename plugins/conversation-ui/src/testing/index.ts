// One session with two batches of work, each text named for the entry that holds it: a rewind and
// another plugin's entry stand between them, and the second batch thinks an empty thought.
import * as Schema from "effect/Schema";
import { Entry, SessionId, type TranscriptApi } from "@usepico/transcript/api";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const s1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const model = { provider: "anthropic", model: "claude-fable-5" };

const input = (n: number, text: string): NewEntry => ({
  kind: "input",
  key: `01KDVDNAZ9GMVY4WD7SY5WW${String(n).padStart(3, "0")}`,
  data: { from: "pico/server", text },
});

const reply = (
  content: ReadonlyArray<Schema.JsonObject>,
  native?: Schema.JsonObject,
): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content,
    stop: "end",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    seen: 1,
    ...(native === undefined ? {} : { native }),
  },
});

const call = (id: string, name: string, args: Schema.JsonObject) => ({
  type: "call",
  id,
  name,
  input: args,
});

export const s1Entries: ReadonlyArray<NewEntry> = [
  { kind: "model", key: "model", data: { model } },
  input(2, "fix login"),
  { kind: "run-start", data: {} },
  reply([{ type: "thinking", text: "THINK-4" }, call("c1", "bash", { command: "INPUT-4" })], {
    x: "NATIVE-4",
  }),
  {
    kind: "tool-result",
    data: { call: "c1", failed: false, text: "OUT-5", output: { o: "OUTPUT-5" } },
  },
  reply([call("c2", "read", { path: "INPUT-6" })]),
  { kind: "tool-result", data: { call: "c2", failed: true, text: "OUT-7" } },
  reply([{ type: "text", text: "done one" }]),
  { kind: "run-end", data: { _tag: "Done" } },
  { kind: "rewind", data: { after: 1 } },
  { kind: "acme/todo", data: { items: ["a"] } },
  input(12, "again"),
  { kind: "run-start", data: {} },
  reply([{ type: "thinking", text: "" }, call("c3", "bash", { command: "INPUT-14" })]),
  { kind: "tool-result", data: { call: "c3", failed: false, text: "OUT-15" } },
  reply([{ type: "text", text: "done two" }]),
  { kind: "run-end", data: { _tag: "Done" } },
];

// s1Entries for a window with pico/rewind-ui, which hides every row a rewind took back: the rewind is
// swapped for another plugin's entry, so that the first batch stays shown and the seqs stay the same.
export const s1EntriesShown: ReadonlyArray<NewEntry> = s1Entries.map((entry) =>
  entry.kind === "rewind" ? { kind: "acme/todo", data: { items: ["b"] } } : entry,
);

// The entries as the transcript holds them when they are its first: seqs 1 to 17, a second apart.
export const s1Stored: ReadonlyArray<Entry> = s1Entries.map(({ kind, key, data }, index) =>
  Schema.decodeSync(Entry)({
    seq: index + 1,
    session: s1,
    at: index * 1000,
    kind,
    key: key ?? null,
    data,
  }),
);

export { holding } from "../ui/scroll/hold.ts";
export { keepInPlace } from "../ui/motion.ts";
export { announcing } from "../ui/scroll/announcing.ts";
export { turning } from "../ui/scroll/turning.ts";

// s1Stored with the rewind swapped for another plugin's entry, for a test that wants every row shown.
export const s1StoredShown: ReadonlyArray<Entry> = s1Stored.map((entry) =>
  entry.kind === "rewind"
    ? Schema.decodeSync(Entry)({ ...entry, kind: "acme/todo", data: { items: ["b"] } })
    : entry,
);
