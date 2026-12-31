import { describe, expect, it } from "@effect/vitest";
import { namedMentions, parseMentions, writeMention } from "./api.ts";

const type = "pico/files-tools/file";

describe("the mention marker", () => {
  it("writes the documented form and parses it back with its positions", () => {
    const marker = writeMention({ label: "login.ts", type, id: "/Users/me/harbor/src/login.ts" });
    expect(marker).toBe(
      "[@login.ts](mention:pico/files-tools/file?id=%2FUsers%2Fme%2Fharbor%2Fsrc%2Flogin.ts)",
    );
    const text = `Fix ${marker}, skip @types/node`;
    expect(parseMentions(text)).toStrictEqual([
      {
        start: 4,
        end: 4 + marker.length,
        label: "login.ts",
        type,
        id: "/Users/me/harbor/src/login.ts",
      },
    ]);
  });

  it.each([
    ["spaces", "my notes 2.md", "/Users/me/harbor/my notes 2.md"],
    ["Chinese", "登录.ts", "/Users/me/港口/登录.ts"],
    ["brackets", "a]b[c", "/x/a]b[c"],
    ["parentheses", "f(1).ts", "/x/f(1).ts"],
    ["quotes", `say "hi" 'there'`, `/x/"q"'s`],
    ["ampersand", "a&b", "/x/a&b?x=1&y=2"],
    ["a closing tag", "</mention>", "/x/</mention>"],
    ["backslashes", "a\\b\\", "/x/a\\b\\"],
    ["a percent sign", "100%", "/x/100%25%zz"],
  ])("round-trips a label and an id with %s", (_name, label, id) => {
    const marker = writeMention({ label, type, id });
    const text = `before ${marker} after`;
    expect(parseMentions(text)).toStrictEqual([
      { start: 7, end: 7 + marker.length, label, type, id },
    ]);
  });

  it("writes a line break in a label and an id on one line and parses it back", () => {
    const label = "a\nb\r\nc\u2028d\\n";
    const marker = writeMention({ label, type, id: "/x/a\nb" });
    expect(marker).toBe(
      "[@a\\nb\\r\\nc\u2028d\\\\n](mention:pico/files-tools/file?id=%2Fx%2Fa%0Ab)",
    );
    expect(parseMentions(marker)).toStrictEqual([
      { start: 0, end: marker.length, label, type, id: "/x/a\nb" },
    ]);
  });

  it("writes a lone surrogate in an id as U+FFFD instead of throwing", () => {
    const marker = writeMention({ label: "x", type, id: "/x/\ud800" });
    expect(parseMentions(marker)[0]?.id).toBe("/x/\ufffd");
  });

  it("finds each marker of a text in order, also two in a row", () => {
    const a = writeMention({ label: "a", type, id: "/a" });
    const b = writeMention({ label: "b", type: "pico/skills/skill", id: "/b/SKILL.md" });
    expect(
      parseMentions(`${a}${b} ${a}`).map(({ label, type: found }) => [label, found]),
    ).toStrictEqual([
      ["a", type],
      ["b", "pico/skills/skill"],
      ["a", type],
    ]);
  });

  it.each([
    ["a typed @name", "see @login.ts and @types/node"],
    ["a web link", "[link](https://example.com)"],
    ["a link whose text has no @", "[a](mention:pico/files-tools/file?id=%2Fa)"],
    ["an unknown scheme", "[@a](mentions:pico/files-tools/file?id=%2Fa)"],
    ["a type of two parts", "[@a](mention:pico/file?id=%2Fa)"],
    ["a type with capitals", "[@a](mention:Pico/files-tools/file?id=%2Fa)"],
    ["a missing id", "[@a](mention:pico/files-tools/file)"],
    ["an empty id", "[@a](mention:pico/files-tools/file?id=)"],
    ["an unclosed marker", "[@a](mention:pico/files-tools/file?id=%2Fa"],
    ["a bad percent escape", "[@a](mention:pico/files-tools/file?id=%E0%A4%A)"],
    ["invalid UTF-8", "[@a](mention:pico/files-tools/file?id=%ED%A0%80)"],
    ["a raw space in the id", "[@a](mention:pico/files-tools/file?id=a b)"],
    ["a line break in the label", "[@a\nb](mention:pico/files-tools/file?id=%2Fa)"],
    ["an unescaped bracket in the label", "[@a[b](mention:pico/files-tools/file?id=%2Fa)"],
  ])("leaves %s as text", (_name, text) => {
    expect(parseMentions(text)).toStrictEqual([]);
  });

  it("recovers a marker that follows a broken one", () => {
    const good = writeMention({ label: "ok", type, id: "/ok" });
    expect(parseMentions(`[@a [@b](nope) [@c ${good}`).map(({ label }) => label)).toStrictEqual([
      "ok",
    ]);
  });

  it.each([
    ["[@ repeated", "[@".repeat(500_000)],
    ["unclosed labels", "[@a".repeat(350_000)],
    ["escaped openers in one label", `[@${"\\[@".repeat(30_000)}]x`],
    ["labels without a link", "[@a]".repeat(250_000)],
    ["types without an id", "[@a](mention:a/b/c".repeat(55_000)],
    ["a long id without a close", `[@a](mention:a/b/c?id=${"%2F".repeat(300_000)}`],
  ])("scans hostile input made of %s in linear time", (_name, text) => {
    const started = performance.now();
    parseMentions(text);
    expect(performance.now() - started).toBeLessThan(30_000);
  });
});

describe("namedMentions", () => {
  const marker = writeMention({ label: "Harbor notes", type, id: "/x/harbor.md" });

  it("shows each marker as its @name and leaves other text as it is", () => {
    const other = writeMention({ label: "a]b[c\\", type, id: "/x/a" });
    expect(namedMentions(`Fix ${marker} and ${other}, see [@x] and @types/node`)).toBe(
      "Fix @Harbor notes and @a]b[c\\, see [@x] and @types/node",
    );
  });

  it("shows a marker the end of the text cut off as its @name so far, at every cut", () => {
    const label = "Harbor \\ notes]";
    const text = `Fix ${writeMention({ label, type, id: "/x/a b" })}`;
    const escaped = "Harbor \\\\ notes\\]";
    expect(namedMentions(text)).toBe(`Fix @${label}`);
    for (let end = 4 + 2; end < text.length; end += 1) {
      const inLabel = Math.min(end - 6, escaped.length);
      const so = escaped.slice(0, inLabel).replace(/\\$/u, "").replace(/\\(.)/gu, "$1");
      expect(namedMentions(text.slice(0, end)), `cut at ${end}`).toBe(`Fix @${so}`);
    }
  });

  it("does not treat a bracket pair that is no marker as cut off", () => {
    expect(namedMentions("[@a](mention:Bad?id=1) [@b](nothing")).toBe(
      "[@a](mention:Bad?id=1) [@b](nothing",
    );
  });

  it("takes linear time on hostile text", () => {
    const started = performance.now();
    namedMentions("[@".repeat(50_000));
    namedMentions("[@a](mention:".repeat(20_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
