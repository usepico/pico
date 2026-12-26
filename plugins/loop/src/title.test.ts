import { describe, expect, it } from "@effect/vitest";
import { titleOf } from "@usepico/loop/api";

describe("titleOf", () => {
  it("is the first line that has text, without the spaces around it", () => {
    expect(titleOf({ text: "\n  Add a dark mode \r\nwith a toggle", images: [] })).toBe(
      "Add a dark mode",
    );
    expect(titleOf({ text: "修复登录 🔑\u2028later" })).toBe("修复登录 🔑");
  });

  it("counts the images of an input without text, and is null without either", () => {
    expect(titleOf({ text: "  ", images: ["a"] })).toBe("1 image");
    expect(titleOf({ text: "", images: ["a", "b"] })).toBe("2 images");
    expect(titleOf({ text: " \n", images: [] })).toBeNull();
    expect(titleOf({ text: "" })).toBeNull();
  });

  it("keeps the first 1,000 characters of a line of letters, and all of a line that has no more", () => {
    const line = "abcdefghij".repeat(100);
    expect(titleOf({ text: line })).toBe(line);
    expect(titleOf({ text: `${line}k` })).toBe(line);
  });

  it("keeps a line of 300 characters whole and cuts a megabyte between two characters", () => {
    const line = "🔑".repeat(300);
    expect(titleOf({ text: line })).toBe(line);
    const family = "👨‍👩‍👧‍👦";
    const title = titleOf({ text: family.repeat(90_000) }) ?? "";
    expect(title.length).toBeLessThan(5_000);
    expect(title.replaceAll(family, "")).toBe("");
    expect(titleOf({ text: `a${"\u0301".repeat(9_000)}` })).not.toBe("");
  });

  it("cuts a first character that is longer than a title between two code points", () => {
    for (const start of ["👨", "👩‍👨"]) {
      const title = titleOf({ text: `${start}${"\u200d👨".repeat(9_000)}` }) ?? "";
      expect(title.length).toBeGreaterThan(300);
      expect(title.length).toBeLessThan(5_000);
      expect(title.isWellFormed()).toBe(true);
    }
  });
});
