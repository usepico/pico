import * as Predicate from "effect/Predicate";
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

const tag = (value: unknown): ReadonlyArray<string> =>
  Predicate.hasProperty(value, "_tag") && Predicate.isString(value._tag) ? [value._tag] : [];

const variant = ({ seq, kind, data }: Entry): string =>
  [
    seq,
    kind,
    ...tag(data),
    ...tag("error" in data ? data.error : undefined),
    ...tag("outcome" in data ? data.outcome : undefined),
  ].join(" ");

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

  it("decodes run-start and resume only when their data is an empty object", () => {
    for (const kind of ["run-start", "resume"]) {
      expect(
        [{}, "x", { x: 1 }].map((data) => Result.isSuccess(decode(row(1018, kind, data)))),
      ).toStrictEqual([true, false, false]);
    }
  });

  it("rejects an unknown kind", () => {
    expect(Result.isFailure(decode(row(1018, "note", {})))).toBe(true);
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
