import { describe, expect, it } from "@effect/vitest";
import { ConversationUi, type Row, rowTypes } from "@usepico/conversation-ui/api";
import askUi from "@usepico/ask/ui";

const seed = (seq: number, kind: string, data: Row["data"] = {}) =>
  ({
    key: String(seq),
    type: rowTypes.entry,
    seqs: [seq],
    data: { kind, key: null, at: 0, data },
  }) as unknown as Row;

const handler = askUi.hooks.find(({ hook }) => hook === ConversationUi.hooks.rows.name);

describe("the rows hook handler", () => {
  it("drops the ask entry, which the card shows, so that no row reads it as raw text, and keeps every other row", () => {
    const rows = [
      seed(1, "input"),
      seed(2, "model-result"),
      seed(3, "pico/ask/ask", { questions: [], replaced: false }),
      seed(4, "acme/other", { x: 1 }),
      {
        key: "5",
        type: "acme/ui/own",
        seqs: [5],
        data: { kind: "pico/ask/ask" },
      } as unknown as Row,
    ];
    const kept = handler?.run(structuredClone(rows)) as ReadonlyArray<Row>;
    expect(handler?.stage).toBe("init");
    expect(kept.map(({ key }) => key)).toStrictEqual(["1", "2", "4", "5"]);
  });
});
