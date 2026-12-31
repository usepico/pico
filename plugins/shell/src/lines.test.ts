import { describe, expect, it } from "vitest";
import { lastLines } from "@usepico/shell/lines";

const bytes = (text: string) => new TextEncoder().encode(text);
const shown = (text: string) => lastLines(bytes(text), true);

describe("lastLines", () => {
  it("keeps the last 6 lines, oldest first, and leaves out trailing blank lines", () => {
    expect(shown("1\n2\n3\n4\n5\n6\n7\n8\n\n  \n")).toStrictEqual(["3", "4", "5", "6", "7", "8"]);
  });

  it("counts the unfinished last line as a line", () => {
    expect(shown("a\nb\nprogress 40%")).toStrictEqual(["a", "b", "progress 40%"]);
  });

  it("has no lines for no output", () => {
    expect(shown("")).toStrictEqual([]);
    expect(shown("\n\n")).toStrictEqual([]);
  });

  it("removes colour codes and other escape sequences", () => {
    expect(
      shown("\u001b[1;31mFAIL\u001b[0m src/a.ts\n\u001b]0;title\u0007ok\u001b[0m\n"),
    ).toStrictEqual(["FAIL src/a.ts", "ok"]);
  });

  it("drops control characters that a terminal does not show", () => {
    expect(shown("a\u0000b\u0008c\td\n")).toStrictEqual(["abc     d"]);
  });

  it("applies the erase-line codes at the column of the cursor", () => {
    expect(shown("Building 100%\r\u001b[Kdone\n")).toStrictEqual(["done"]);
    expect(shown("Progress 99%\r\u001b[2Kok")).toStrictEqual(["ok"]);
    expect(shown("abcdef\r\u001b[0Kxy")).toStrictEqual(["xy"]);
    expect(shown("abcdef\rxy\u001b[1Kz")).toStrictEqual(["  zdef"]);
    expect(shown("abcdef\rxy\u001b[1K")).toStrictEqual(["   def"]);
  });

  it("shows a line as a terminal does after carriage returns", () => {
    expect(shown("10%\r50%\r100%\nnext\r\n")).toStrictEqual(["100%", "next"]);
    expect(shown("abcdef\rXY\n")).toStrictEqual(["XYcdef"]);
  });

  it("cuts a line to 200 characters between graphemes", () => {
    const family = "👨‍👩‍👧";
    const [line] = shown(`${"a".repeat(198)}${family}\n`);
    expect(line).toBe("a".repeat(198));
    expect(shown("é".repeat(300))[0]).toBe("é".repeat(200));
  });

  it("starts at a whole line when the window starts inside the output", () => {
    expect(lastLines(bytes("lf\u001b[31mred\nfull\n"), false)).toStrictEqual(["full"]);
  });

  it("skips the broken half of a character at the start of the window", () => {
    const all = bytes("é");
    expect(lastLines(all.subarray(1), false)).toStrictEqual([]);
    expect(lastLines(new Uint8Array([...all.subarray(1), ...bytes("ü ok")]), false)).toStrictEqual([
      "ü ok",
    ]);
  });

  it("drops what can be the rest of an escape sequence at the start of a window with no line break", () => {
    expect(lastLines(bytes("1;31mold \u001b[32mgreen\u001b[0m tail"), false)).toStrictEqual([
      "old green tail",
    ]);
  });

  it("shows the end of a line longer than the window that ends in a line break", () => {
    const window = bytes(`${"x".repeat(65_536)}\n`);
    expect(lastLines(window, false)).toStrictEqual(["x".repeat(200)]);
  });

  it("leaves out an escape sequence that the output ends in the middle of", () => {
    expect(shown("work\u001b[31")).toStrictEqual(["work"]);
    expect(shown("work\u001b[")).toStrictEqual(["work"]);
    expect(shown("work\u001b")).toStrictEqual(["work"]);
    expect(shown("work\u001b]0;ti")).toStrictEqual(["work"]);
  });

  it("overwrites whole graphemes", () => {
    expect(shown("e\u0301\rX\n")).toStrictEqual(["X"]);
    expect(shown("👨\u200d👩\rab\n")).toStrictEqual(["ab"]);
  });

  it("keeps the characters of the private use area that icon fonts draw", () => {
    expect(shown("\uE000 build\n\uE001\uE002 done\n")).toStrictEqual([
      "\uE000 build",
      "\uE001\uE002 done",
    ]);
  });

  it("accepts escape sequences of two bytes and with intermediate bytes", () => {
    expect(shown("\u001b[32mok\u001b(B\u001b[m\n")).toStrictEqual(["ok"]);
    expect(shown("a\u001b7b\u001b8c\u001b=d\n")).toStrictEqual(["acd"]);
    expect(shown("work\u001b(")).toStrictEqual(["work"]);
    expect(shown("work\u001b#")).toStrictEqual(["work"]);
  });

  it("gives wide characters two columns and blanks the other half of one that is overwritten", () => {
    expect(shown("界X\rA")).toStrictEqual(["A X"]);
    expect(shown("ab\r界")).toStrictEqual(["界"]);
    expect(shown("a界b\r\u001b[Cx")).toStrictEqual(["x界b"]);
    expect(shown("界界\r a")).toStrictEqual([" a界"]);
  });

  it("joins a character without width to the cell before it, also across an escape sequence", () => {
    expect(shown("e\u001b[31m\u0301\rX")).toStrictEqual(["X"]);
    expect(shown("e\u001b[31m\u0301f")).toStrictEqual(["e\u0301f"]);
  });

  it("moves a tab to the next multiple of 8 columns", () => {
    expect(shown("A\tB\rX")).toStrictEqual(["X       B"]);
    expect(shown("12345678\tC")).toStrictEqual(["12345678        C"]);
  });

  it("saves and restores the column within the line", () => {
    expect(shown("ABC\u001b7XYZ\u001b8!")).toStrictEqual(["ABC!YZ"]);
    expect(shown("ABC\u001b[sXYZ\u001b[u!")).toStrictEqual(["ABC!YZ"]);
    expect(shown("ABC\u001b7\nXYZ\u001b8!")).toStrictEqual(["ABC", "!YZ"]);
  });

  it("drops an escape sequence that is broken in the middle of the output and keeps the line break", () => {
    expect(shown("work\u001b[31\nnext")).toStrictEqual(["work", "next"]);
    expect(shown("work\u001b(\nnext")).toStrictEqual(["work", "next"]);
    expect(shown("work\u001b\nnext")).toStrictEqual(["work", "next"]);
  });
});
