import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Entry } from "@usepico/transcript/api";
import { workedLabel } from "@usepico/conversation-ui/duration";
import { foldRows, seedRows } from "@usepico/conversation-ui/rows";

const session = "01KDVDNA006WS0A7AS7VS1T4T1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const entry = (seq: number, at: number, kind: string, data: Schema.Json) =>
  Schema.decodeSync(Entry)({ seq, session, at, kind, key: null, data });

const reply = (seq: number, at: number, content: ReadonlyArray<Schema.Json>) =>
  entry(seq, at, "model-result", { _tag: "Reply", model, content, stop: "end", usage, seen: 1 });

const folded = (entries: ReadonlyArray<Entry>) => foldRows(seedRows(entries));

describe("the steps row of a run that may be paused", () => {
  it("gives an open steps row the time of the newest entry as lastAt, for the label of a paused run", () => {
    const work = [
      entry(1, 1000, "input", { text: "go" }),
      entry(2, 2000, "run-start", {}),
      reply(3, 3000, [{ type: "call", id: "a", name: "bash", input: {} }]),
      entry(4, 4500, "resume", {}),
    ];
    expect(folded(work)[1]?.data).toMatchObject({ closedAt: null, lastAt: 4500 });
  });

  it("is Worked for with the time up to the last entry while the run is paused, however late it is", () => {
    const open = { openedAt: 1_000, closedAt: null, lastAt: 3_000 };
    expect(workedLabel(open, 5_000, true)).toBe("Worked for 2s");
    expect(workedLabel(open, 600_000, true)).toBe("Worked for 2s");
  });
});
