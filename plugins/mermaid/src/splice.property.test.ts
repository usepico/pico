import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { parse } from "@usepico/markdown-ui/api";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { spliceFence } from "@usepico/mermaid/splice";

const line = Schema.Literals([
  "flowchart TD",
  "  A --> B",
  "    deep",
  "",
  "  ",
  "x",
  "%% note",
  "- item",
  "> q",
]);
const lines = Schema.NonEmptyArray(line).check(Schema.isMaxLength(5));
const container = Schema.Literals(["none", "list", "quote"]);
const ending = Schema.Literals(["\n", "\r\n"]);
const marker = Schema.Literals(["```", "~~~", "````"]);
const lang = Schema.Literals(["mermaid", "Mermaid", "MERMAID"]);

const blanked = (source: string) => JSON.stringify(mapDiagramFences(parse(source), () => ""));

// The fence's own text lines are first and last non-blank, so that they read back as typed.
const trimmed = (each: ReadonlyArray<string>) => {
  const kept = each.map((entry) => (entry.trim() === "" ? "" : entry));
  while (kept.length > 0 && kept[0] === "") kept.shift();
  while (kept.length > 0 && kept.at(-1) === "") kept.pop();
  return kept;
};

describe("spliceFence", () => {
  it.prop(
    "keeps every other line of the reply, and the fence is read back with exactly the new text",
    { body: lines, after: lines, container, ending, marker, lang, closed: Schema.Boolean },
    withRerunHint((input) => {
      const body = trimmed(input.body);
      const after = trimmed(input.after);
      if (body.length === 0 || after.length === 0) return;
      const prefix = input.container === "list" ? "  " : input.container === "quote" ? "> " : "";
      const wrap = (each: string) => (each === "" ? prefix.trimEnd() : prefix + each);
      const open = `${input.container === "list" ? "- item\n\n" : ""}${prefix}${input.marker}${input.lang}`;
      const close = `${prefix}${input.marker}`;
      const eol = input.ending;
      const head = `Intro${eol}${eol}${open.replaceAll("\n", eol)}${eol}`;
      const tail = input.closed ? `${eol}${close}${eol}${eol}Outro` : "";
      const source = `${head}${body.map(wrap).join(eol)}${tail}`;
      const before = diagramFences(parse(source));
      if (before.length !== 1) return;
      const text = after.join("\n");
      const result = spliceFence(source, 0, text);
      expect(result).toBeDefined();
      if (result === undefined) return;
      expect(result.startsWith(head)).toBe(true);
      expect(result.endsWith(tail)).toBe(true);
      expect(diagramFences(parse(result))).toStrictEqual([text]);
      expect(blanked(result)).toBe(blanked(source));
    }),
    property({ runs: 1_000, dailyRuns: 50_000, size: 12 }),
  );

  it("refuses a text with a line that closes the fence early", () => {
    const source = "Intro\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nOutro";
    expect(spliceFence(source, 0, "flowchart TD\n```\n  A --> B")).toBeUndefined();
  });

  it("changes the second of two identical fences when only that one is asked for", () => {
    const one = "```mermaid\nx\n```";
    expect(spliceFence(`${one}\n\n${one}`, 1, "y")).toBe(`${one}\n\n\`\`\`mermaid\ny\n\`\`\``);
  });
});
