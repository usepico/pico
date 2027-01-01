import { describe, expect, it } from "@effect/vitest";
import { parseMentions, readMention, writeMention } from "./api.ts";

const type = "pico/files-tools/file";

const hrefOf = (marker: string) => marker.slice(marker.indexOf("](") + 2, -1);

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
        href: "mention:pico/files-tools/file?id=%2FUsers%2Fme%2Fharbor%2Fsrc%2Flogin.ts",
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
      { start: 7, end: 7 + marker.length, label, type, id, href: hrefOf(marker) },
    ]);
  });

  it("writes a line break in a label and an id on one line and parses it back", () => {
    const label = "a\nb\r\nc\u2028d\\n";
    const marker = writeMention({ label, type, id: "/x/a\nb" });
    expect(marker).toBe(
      "[@a%0Ab%0D%0Ac\u2028d%5Cn](mention:pico/files-tools/file?id=%2Fx%2Fa%0Ab)",
    );
    expect(parseMentions(marker)).toStrictEqual([
      { start: 0, end: marker.length, label, type, id: "/x/a\nb", href: hrefOf(marker) },
    ]);
  });

  it.each([
    ["a bracket pair", "[id].tsx", "%5Bid%5D.tsx"],
    ["a percent sign", "100%.md", "100%25.md"],
    ["backslashes", "a\\b\\", "a%5Cb%5C"],
    ["a line feed", "a\nb", "a%0Ab"],
    ["a carriage return", "a\rb", "a%0Db"],
    ["an encoded look-alike", "%5B", "%255B"],
    ["a bracket after text", "a [@notes.md", "a %5B@notes.md"],
    ["Chinese, a digit and a space", "登录 2.ts", "登录 2.ts"],
    ["parentheses", "f(1).ts", "f(1).ts"],
    ["an emoji", "登😀", "登😀"],
  ])("writes the label with %s and reads it back", (_name, label, written) => {
    const marker = writeMention({ label, type, id: "/w/x" });
    expect(marker).toBe(`[@${written}](mention:pico/files-tools/file?id=%2Fw%2Fx)`);
    expect(parseMentions(marker)[0]?.label).toBe(label);
  });

  it.each([
    ["a percent sign", "[@100%.md]", "100%.md"],
    ["lowercase hex", "[@a%5bb]", "a%5bb"],
    ["a space code", "[@a%20b]", "a%20b"],
    ["a bad code", "[@a%zzb%]", "a%zzb%"],
    ["a coded percent before a code", "[@%255B%5B]", "%5B["],
  ])("reads a label written by hand with %s as it stands", (_name, open, label) => {
    const [found] = parseMentions(`${open}(mention:pico/files-tools/file?id=%2Fa)`);
    expect(found?.label).toBe(label);
  });

  it("reads a marker after an open marker and a trailing backslash as one mention", () => {
    const marker = writeMention({ label: "notes.md", type, id: "/w/notes.md" });
    const [found, ...rest] = parseMentions(`see [@a \\${marker}`);
    expect(rest).toStrictEqual([]);
    expect(found).toMatchObject({ start: 9, label: "notes.md", id: "/w/notes.md" });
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
    ["coded openers in one label", `[@${"%5B@".repeat(30_000)}]`],
    ["backslashes before openers", `[@a ${"\\[@".repeat(30_000)}]`],
    ["labels without a link", "[@a]".repeat(250_000)],
    ["types without an id", "[@a](mention:a/b/c".repeat(55_000)],
    ["a long id without a close", `[@a](mention:a/b/c?id=${"%2F".repeat(300_000)}`],
  ])("scans hostile input made of %s in linear time", (_name, text) => {
    const started = performance.now();
    parseMentions(text);
    expect(performance.now() - started).toBeLessThan(30_000);
  });

  describe("reading a mention href", () => {
    it.each([
      ["spaces", "my notes 2.md", "/Users/me/harbor/my notes 2.md"],
      ["Chinese", "登录.ts", "/Users/me/港口/登录.ts"],
      ["parentheses", "f(1).ts", "/x/f(1).ts"],
      ["a question mark, a hash and an ampersand", "a?b#c&d", "/x/a?b#c&d=1"],
      ["a percent sign", "100%", "/x/100%25%zz"],
      ["a line number", "notes:12", "/x/notes:12"],
    ])("gives the type and the decoded id that the marker holds, with %s", (_name, label, id) => {
      const [found] = parseMentions(writeMention({ label, type, id }));
      expect(found?.href.startsWith("mention:")).toBe(true);
      expect(readMention(found?.href ?? "")).toStrictEqual({ type, id });
    });

    it.each([
      ["a web link", "https://example.com/a?id=1"],
      ["no scheme", "pico/files-tools/file?id=%2Fa"],
      ["another scheme", "mentions:pico/files-tools/file?id=%2Fa"],
      ["a scheme of the same length", "message:pico/files-tools/file?id=%2Fa"],
      ["a scheme in capitals", "MENTION:pico/files-tools/file?id=%2Fa"],
      ["a type of two parts", "mention:pico/file?id=%2Fa"],
      ["a type with capitals", "mention:Pico/files-tools/file?id=%2Fa"],
      ["no id", "mention:pico/files-tools/file"],
      ["an empty id", "mention:pico/files-tools/file?id="],
      ["a bad percent escape", "mention:pico/files-tools/file?id=%E0%A4%A"],
      ["invalid UTF-8", "mention:pico/files-tools/file?id=%ED%A0%80"],
      ["a raw space in the id", "mention:pico/files-tools/file?id=a b"],
      ["a raw slash in the id", "mention:pico/files-tools/file?id=/a"],
      ["a second parameter", "mention:pico/files-tools/file?id=%2Fa&x=1"],
      ["a fragment", "mention:pico/files-tools/file?id=%2Fa#top"],
      ["a closing parenthesis", "mention:pico/files-tools/file?id=%2Fa)"],
      ["a marker around it", "[@a](mention:pico/files-tools/file?id=%2Fa)"],
      ["text before it", " mention:pico/files-tools/file?id=%2Fa"],
      [
        "two mentions",
        "mention:pico/files-tools/file?id=%2Famention:pico/files-tools/file?id=%2Fb",
      ],
      ["an empty href", ""],
    ])("gives undefined for %s", (_name, href) => {
      expect(readMention(href)).toBeUndefined();
    });
  });
});
