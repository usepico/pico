import { describe, expect, it } from "vitest";
import { highlight, languageOf } from "./index.ts";

const joined = (text: string, lang = "ts") =>
  highlight(lang, text)
    ?.map(([part]) => part)
    .join("");

describe("highlight", () => {
  it("gives each run its syntax", () => {
    const runs = highlight("ts", 'const dock = "north"; // berth');
    expect(runs?.find(([part]) => part.startsWith("const"))?.[1]).toBe("keyword");
    expect(runs?.find(([part]) => part === '"north"')?.[1]).toBe("string");
    expect(runs?.find(([part]) => part.startsWith("// berth"))?.[1]).toBe("comment");
  });

  it("colors the heading and inline code of markdown, the tag and attribute of HTML, and leaves JSX text between tags plain", () => {
    const syntaxOfPart = (lang: string, text: string, part: string) =>
      highlight(lang, text)?.find(([each]) => each.startsWith(part))?.[1];
    const markdown = "# Hello\n\n**bold** and `code` [a](http://x)";
    expect(syntaxOfPart("md", markdown, "# Hello")).toBe("function");
    expect(syntaxOfPart("md", markdown, "`code`")).toBe("string");
    expect(syntaxOfPart("md", markdown, "a")).toBe("string");
    expect(syntaxOfPart("md", markdown, "http://x")).toBe("string");
    expect(syntaxOfPart("md", markdown, "**bold**")).toBeUndefined();
    const html = '<div class="a">hi</div>';
    expect(syntaxOfPart("html", html, "div ")).toBe("function");
    expect(syntaxOfPart("html", html, "class")).toBe("number");
    expect(syntaxOfPart("css", "a.b{color:red}", ".b")).toBe("type");
    expect(syntaxOfPart("rust", "fn main() { 'a: loop {} }", "'a")).toBe("type");
    expect(syntaxOfPart("jsx", "const a = <div>text</div>;", "text")).toBeUndefined();
  });

  it("keeps the text whole of an emoji, a lone surrogate, CRLF line ends, a NUL past 8 KB, tabs with no final newline, and nothing", () => {
    for (const text of [
      'const a = "😀"; // 😀\nlet b = 1',
      'const a = "\ud800"; let b = 1',
      "const a = 1;\r\nconst b = 2;\r\n",
      `${"const a = 1;\n".repeat(700)}\0const b = 2;\n`,
      "\tconst a\t= 1;",
      "",
    ])
      expect(joined(text)).toBe(text);
  });

  it("answers undefined for a language it does not know", () => {
    expect(highlight("nonsense-lang", "a")).toBeUndefined();
  });
});

describe("languageOf", () => {
  it("reads a file name as its language by extension in any case, by name for Dockerfile and Makefile, and as none for plain text, no extension or an unknown one", () => {
    expect(
      Object.fromEntries(
        [
          "harbor.ts",
          "/a/b/HARBOR.TS",
          "x.tsx",
          "a.yml",
          "/src/Dockerfile",
          "Makefile",
          "notes.txt",
          "LICENSE",
          "data.nonsense-ext",
          "/dir.ts/README",
        ].map((path) => [path, languageOf(path)]),
      ),
    ).toStrictEqual({
      "harbor.ts": "ts",
      "/a/b/HARBOR.TS": "ts",
      "x.tsx": "tsx",
      "a.yml": "yml",
      "/src/Dockerfile": "dockerfile",
      Makefile: "makefile",
      "notes.txt": undefined,
      LICENSE: undefined,
      "data.nonsense-ext": undefined,
      "/dir.ts/README": undefined,
    });
  });
});
