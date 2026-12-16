import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { ViewOp } from "@usepico/ui-api";

const decode = Schema.decodeUnknownSync(ViewOp);

describe("ViewOp", () => {
  it("decodes a snapshot of a daemon row as it was sent", () => {
    const node = {
      t: "View",
      p: { style: { padding: 12, borderRadius: "$radius", backgroundColor: "$card" } },
      c: [
        { t: "Text", p: { style: { fontWeight: "600" } }, c: ["build"] },
        {
          t: "Pressable",
          p: {
            onPress: { call: { action: "acme/jobs/cancel", input: { id: "j1" } } },
            label: "Cancel build",
          },
          c: ["Cancel"],
        },
        {
          t: "Text",
          p: { style: { fontFamily: "$font-mono" } },
          c: ["exit ", { t: "Text", p: { style: { color: "$syntax.number" } }, c: ["0"] }],
        },
        { t: "Subscribe", p: { action: "acme/jobs/progress", input: { id: "j1" } } },
      ],
    };
    const snapshot = { _tag: "Snapshot", rows: [{ key: "j1", order: "0001", node }] };
    expect(decode(snapshot)).toEqual(snapshot);
  });

  it("decodes a put", () => {
    const put = { _tag: "Put", row: { key: "e2", order: "0002", node: "hi" } };
    expect(decode(put)).toEqual(put);
  });

  it("decodes a drop", () => {
    const drop = { _tag: "Drop", key: "e2" };
    expect(decode(drop)).toEqual(drop);
  });

  it("fails a snapshot when one row holds a device-only node", () => {
    const row = {
      key: "e1",
      order: "0001",
      node: { t: "Switch", p: { value: true, onChange: { event: "x" } } },
    };
    expect(() => decode({ _tag: "Snapshot", rows: [row] })).toThrow();
  });
});
