import { describe, expect, it } from "vitest";
import { highlight, languageOf, slices, type Run } from "./index.ts";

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
    expect(highlight("ansi", "a")).toBeUndefined();
  });

  it("gives the text of a removed line of a diff the deleted syntax and the text of an added line the inserted one, and the sign neither", () => {
    const runs = highlight("diff", " keep\n-old\n+new\n");
    expect(runs?.find(([part]) => part === "old")?.[1]).toBe("deleted");
    expect(runs?.find(([part]) => part === "new")?.[1]).toBe("inserted");
    expect(runs?.find(([part]) => part === "-")?.[1]).toBe("punctuation");
    expect(runs?.find(([part]) => part.includes("keep"))?.[1]).toBeUndefined();
  });
});

const merged = (runs: ReadonlyArray<Run>) => {
  const out: Array<Run> = [];
  for (const [part, syntax] of runs) {
    const last = out.at(-1);
    if (last !== undefined && last[1] === syntax) out[out.length - 1] = [last[0] + part, syntax];
    else out.push([part, syntax]);
  }
  return out;
};

const sliced = (lang: string, text: string, size: number, longestLine?: number) => {
  const source = slices(lang, text, longestLine);
  const runs: Array<Run> = [];
  let steps = 0;
  while (source !== undefined && !source.done) {
    runs.push(...source.step(size));
    steps++;
  }
  return { runs, steps, covered: source?.covered };
};

describe("slices", () => {
  it("colors a block comment and a template string that cross a slice edge as highlight does for the whole text", () => {
    for (let pad = 16370; pad < 16395; pad++) {
      const text = `/* ${"a".repeat(pad)}\r\n b */ const s = \`${"b".repeat(pad)}\r\n\` + 1;\r\n"😀" \ud800 end`;
      const { runs, steps } = sliced("ts", text, 1);
      expect(steps).toBeGreaterThan(1);
      expect(merged(runs)).toEqual(merged(highlight("ts", text) ?? []));
      expect(runs.map(([part]) => part).join("")).toBe(text);
      expect(runs.find(([part]) => part.includes("b */"))?.[1]).toBe("comment");
    }
  });

  it("gives back the text of an empty text, no final newline and CRLF", () => {
    for (const text of [
      "",
      "a",
      "const a = 1;\r\n",
      "\n\n",
      `${"const a = 1;\r\n".repeat(3000)}x`,
    ]) {
      const { runs, covered } = sliced("ts", text, 1);
      expect(runs.map(([part]) => part).join("")).toBe(text);
      expect(covered).toBe(text.length);
    }
  });

  it("gives back the text for every slice edge with a line end, an empty line, an emoji or a lone surrogate on either side", () => {
    const pieces = ["\r", "\n", "\r\n", "\n\n", "😀", "\ud800", "x"];
    for (const before of pieces)
      for (const after of pieces) {
        for (const pad of [0, 16382, 16383, 16384, 16385]) {
          const head = `${"a\n".repeat(pad >> 1)}${pad % 2 === 1 ? "b" : ""}`;
          const text = `${head}${before}${after}const x = 1;\n`;
          const { runs, covered } = sliced("ts", text, pad === 0 ? 1 : 16384);
          expect(runs.map(([part]) => part).join("")).toBe(text);
          expect(covered).toBe(text.length);
        }
      }
  });

  it("gives a CR at a slice edge once", () => {
    const text = `${"a\n".repeat(8192)}\rconst x = 1;\n`;
    expect(
      sliced("ts", text, 16384)
        .runs.map(([part]) => part)
        .join(""),
    ).toBe(text);
  });

  it("colors the lines around a line over the limit, and a comment holding it goes on after it", () => {
    const dock = 'const dock = "north"; // berth';
    const long = "x".repeat(65537);
    const around = sliced("ts", `${dock}\n${long}\nconst b = 2;\n`, 16384, 65536).runs;
    expect(around.find(([part]) => part.startsWith("const"))?.[1]).toBe("keyword");
    expect(around.find(([part]) => part.includes("xxx"))?.[1]).toBeUndefined();
    expect(around.findLast(([part]) => part.startsWith("const"))?.[1]).toBe("keyword");
    const comment = sliced("ts", `/*\n${long}\nstill */ const c = 3;\n`, 16384, 65536).runs;
    expect(comment.find(([part]) => part.includes("still"))?.[1]).toBe("comment");
    expect(comment.map(([part]) => part).join("")).toBe(`/*\n${long}\nstill */ const c = 3;\n`);
  });

  it("colors a line of 65,539 characters when no limit is given", () => {
    const text = `const ${"x".repeat(65533)} = 1;`;
    expect(highlight("ts", text)?.[0]).toEqual(["const ", "keyword"]);
    expect(sliced("ts", text, 16384).runs[0]).toEqual(["const ", "keyword"]);
    expect(sliced("ts", text, 16384, 65536).runs[0]?.[1]).toBeUndefined();
  });

  it("answers undefined for a language it does not know", () => {
    expect(slices("nonsense-lang", "a")).toBeUndefined();
    expect(slices("ansi", "a")).toBeUndefined();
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
