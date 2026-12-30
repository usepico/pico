import { describe, expect, it } from "@effect/vitest";
import { type Entry, SessionId, Seq } from "@usepico/transcript/api";
import { titleIn, titleOf } from "./api.ts";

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

const entry = (kind: string, data: Entry["data"], seq: number): Entry => ({
  seq: Seq.make(seq),
  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR"),
  at: 0,
  kind,
  key: null,
  data,
});

const said = (text: string, seq: number, notice?: true) =>
  entry("input", { from: "acme/notes", text, ...(notice === undefined ? {} : { notice }) }, seq);

describe("titleIn", () => {
  it("is the title of the first input that is not a notice, whatever entries and later inputs come", () => {
    expect(
      titleIn([
        entry("model", { _tag: "Model" }, 1),
        said("Job 7 is done", 2, true),
        entry("tool-result", { text: "Fix the login" }, 3),
        said("Add a dark mode\nwith a toggle", 4),
        said("Fix the login", 5),
      ]),
    ).toBe("Add a dark mode");
  });

  it("passes over a notice the outline cut to its first line, which has no text", () => {
    expect(
      titleIn([
        entry("input", { from: "pico/jobs", notice: true, firstLine: "Job 7 is done" }, 1),
        said("Fix the login", 2),
      ]),
    ).toBe("Fix the login");
  });

  it("is null when the input that decides cannot be read, even if a later one can", () => {
    expect(titleIn([entry("input", "not an input", 1), said("Fix the login", 2)])).toBeNull();
    expect(titleIn([said("  ", 1)])).toBeNull();
  });

  it("is undefined while no input decides, which is also when there is no input", () => {
    expect(titleIn([])).toBeUndefined();
    expect(titleIn([entry("model", {}, 1), said("Job 7 is done", 2, true)])).toBeUndefined();
  });

  it("is the stored title, before the first input and whatever inputs come after it", () => {
    const stored = (title: string, seq: number) => entry("title", { title }, seq);
    expect(titleIn([said("Fix the login", 1), stored("Login timeouts", 2)])).toBe("Login timeouts");
    expect(titleIn([stored("Login timeouts", 1), said("Fix the login", 2)])).toBe("Login timeouts");
    expect(titleIn([stored("Login timeouts", 1)])).toBe("Login timeouts");
  });

  it("is the first line when the stored title cannot be read", () => {
    expect(titleIn([said("Fix the login", 1), entry("title", { name: "x" }, 2)])).toBe(
      "Fix the login",
    );
    expect(titleIn([said("Fix the login", 1), entry("title", { title: " " }, 2)])).toBe(
      "Fix the login",
    );
  });
});
