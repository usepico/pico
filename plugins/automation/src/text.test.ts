import { describe, expect, it } from "vitest";
import { errorLine, oneLine } from "./text.ts";

describe("oneLine", () => {
  it("keeps a text of 200 characters and cuts a longer one to 200 ending in …", () => {
    expect(oneLine("a".repeat(200))).toBe("a".repeat(200));
    expect(oneLine("a".repeat(201))).toBe(`${"a".repeat(199)}…`);
  });

  it("does not split a surrogate pair at the cut", () => {
    const text = `${"a".repeat(198)}😀😀`;
    expect(oneLine(text)).toBe(`${"a".repeat(198)}…`);
  });

  it("turns runs of whitespace and line breaks into one space", () => {
    expect(oneLine("  a \n\n b\t\tc  ")).toBe("a b c");
  });
});

describe("errorLine", () => {
  it("shows a string as it is, an object by its message, and anything else as compact JSON", () => {
    expect(errorLine("no disk")).toBe("no disk");
    expect(errorLine({ message: "no disk", code: 7 })).toBe("no disk");
    expect(errorLine({ message: "  ", code: 7 })).toBe('{"message":" ","code":7}');
    expect(errorLine({ host: "a", code: 7 })).toBe('{"host":"a","code":7}');
    expect(errorLine([1, 2])).toBe("[1,2]");
    expect(errorLine(null)).toBe("null");
  });
});
