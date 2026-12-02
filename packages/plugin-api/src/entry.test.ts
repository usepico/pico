import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Entry } from "@pico/plugin-api";
import { S1 } from "@pico/plugin-api/testing";

const rowText = (seq: number, kind: string, data: string) =>
  `{"seq":${seq},"session":"${S1.session.id}","at":${S1.session.created_at + seq},"kind":"${kind}","data":${data}}`;

const row = (seq: number, kind: string, data: unknown) => ({
  seq,
  session: "01KDVDNA006WS0A7AS7VS1T4TR",
  at: 1767225600000 + seq,
  kind,
  data,
});

const variant = (entry: Entry): string => {
  switch (entry.kind) {
    case "input":
    case "run-start":
    case "resume":
      return `${entry.seq} ${entry.kind}`;
    case "run-end":
      return `${entry.seq} ${entry.kind} ${entry.data._tag}`;
    case "model-result":
      return entry.data._tag === "Error"
        ? `${entry.seq} ${entry.kind} Error ${entry.data.error._tag}`
        : `${entry.seq} ${entry.kind} ${entry.data._tag}`;
    case "action-result":
      return `${entry.seq} ${entry.kind} ${entry.data._tag} ${entry.data.outcome._tag}`;
  }
};

const decode = Schema.decodeUnknownResult(Entry);

describe("Entry", () => {
  it("decodes the 17 entries of S1 in design section 6 and encodes them back to the same JSON", () => {
    const rows = S1.entries.map(({ seq, kind, data }) => rowText(seq, kind, data));
    const entries = rows.map((text) => Schema.decodeUnknownSync(Entry)(JSON.parse(text)));
    expect(entries.map(variant)).toStrictEqual([
      "1001 input",
      "1002 run-start",
      "1003 model-result Reply",
      "1004 action-result Direct Success",
      "1005 model-result Reply",
      "1006 run-end Done",
      "1007 input",
      "1008 run-start",
      "1009 model-result Reply",
      "1010 action-result Nested Success",
      "1011 action-result Direct Success",
      "1012 model-result Error Transient",
      "1013 model-result Reply",
      "1014 resume",
      "1015 action-result Direct Failure",
      "1016 model-result Reply",
      "1017 run-end Done",
    ]);
    expect(entries.map((entry) => JSON.stringify(Schema.encodeSync(Entry)(entry)))).toStrictEqual(
      rows,
    );
  });

  it("rejects an unknown kind", () => {
    expect(Result.isFailure(decode(row(1018, "note", { text: "hello" })))).toBe(true);
  });

  it("rejects a Failure outcome with an unknown code", () => {
    const skipped = {
      _tag: "Direct",
      call: "c4",
      outcome: { _tag: "Failure", code: "skipped", message: "not run" },
    };
    expect(Result.isFailure(decode(row(1018, "action-result", skipped)))).toBe(true);
  });

  it("rejects a Failed run-end without an error", () => {
    expect(Result.isFailure(decode(row(1018, "run-end", { _tag: "Failed" })))).toBe(true);
    expect(
      Result.isSuccess(
        decode(row(1018, "run-end", { _tag: "Failed", error: "no model selected" })),
      ),
    ).toBe(true);
  });
});
