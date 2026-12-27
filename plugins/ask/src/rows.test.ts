import { describe, expect, it } from "@effect/vitest";
import { ConversationUi, rowTypes } from "@usepico/conversation-ui/api";
import { foldRows, seedRows } from "@usepico/conversation-ui/rows";
import askUi from "@usepico/ask/ui";
import { asking, entry } from "../test/card.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const call = { type: "call", id: "call_1", name: "ask", input: { questions: [] } };

const conversation = () => [
  entry("model", { model }, "model"),
  entry("input", { from: "pico/server", text: "decide" }, "01KDVDNAZ9GMVY4WD7SY5WW001"),
  entry("run-start", {}),
  entry("model-result", {
    _tag: "Reply",
    model,
    content: [call],
    stop: "end",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    seen: 1,
  }),
  asking([{ question: "Which?" }]),
  entry("wait-for-user", {}),
  entry("tool-result", { call: "call_1", failed: false, text: "Asked." }),
  entry("run-end", { _tag: "WaitingForUser" }),
];

const handler = askUi.hooks.find(({ hook }) => hook === ConversationUi.hooks.rows.name);

describe("the rows hook handler", () => {
  it("drops the ask entry, which the card shows, so that no row reads it as raw text, and keeps the work around it in its steps row", () => {
    const seed = seedRows(conversation());
    const types = (rows: ReadonlyArray<{ readonly type: string }>) => rows.map(({ type }) => type);
    expect(types(foldRows(seed))).toContain(rowTypes.entry);
    const dropped = handler?.run(structuredClone(seed)) as typeof seed;
    const rows = foldRows(dropped);
    expect(types(rows)).toStrictEqual([
      rowTypes.user,
      rowTypes.steps,
      rowTypes.runEnd,
    ]);
  });
});
