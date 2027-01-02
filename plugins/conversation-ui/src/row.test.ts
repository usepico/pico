import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Row } from "@usepico/conversation-ui/api";

const decode = Schema.decodeUnknownOption(Row);
const row = { key: "7", type: "acme/notes-ui/notes", seqs: [7, 8], data: null };

describe("a row", () => {
  it("has a type named like an action, and a key, the seqs it stands for and data", () => {
    expect(Option.isSome(decode(row))).toBe(true);
    expect(Option.isNone(decode({ ...row, type: "notes" }))).toBe(true);
  });
});
