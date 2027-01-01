import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";
import { property } from "@usepico/kernel/testing";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { spliceFence } from "@usepico/mermaid/splice";
import { scriptedModels } from "@usepico/models/testing";
import { asMermaid } from "../test/mermaid.ts";
import { blocksOf } from "./blocks.ts";

const line = Schema.Literals([
  "flowchart TD",
  "  A --> B",
  "    deep",
  "",
  "x",
  "%% note",
  "- item",
  "> q",
]);
const Input = Schema.Struct({
  body: Schema.NonEmptyArray(line).check(Schema.isMaxLength(5)),
  after: Schema.NonEmptyArray(line).check(Schema.isMaxLength(5)),
  container: Schema.Literals(["none", "list", "quote"]),
  ending: Schema.Literals(["\n", "\r\n"]),
  marker: Schema.Literals(["```", "~~~", "````"]),
  lang: Schema.Literals(["mermaid", "Mermaid", "MERMAID"]),
  closed: Schema.Boolean,
});
const config = property({ runs: 300, dailyRuns: 20_000, size: 12 });

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const blanked = (blocks: Parameters<typeof mapDiagramFences>[0]) =>
  mapDiagramFences(blocks, () => "");

// The first and last line of a fence's text are not blank, or markdown would not give them back as typed.
const trimmed = (each: ReadonlyArray<string>) => {
  const kept = [...each];
  while (kept[0] === "") kept.shift();
  while (kept.at(-1) === "") kept.pop();
  return kept;
};

// Writes a reply with one fence in the given container and ending, splices a new text into it, and
// answers what came out beside what went in.
const attempt = (input: typeof Input.Type) =>
  Effect.gen(function* () {
    const body = trimmed(input.body);
    const after = trimmed(input.after);
    if (body.length === 0 || after.length === 0) return true;
    const prefix = input.container === "list" ? "  " : input.container === "quote" ? "> " : "";
    const eol = input.ending;
    const lead = input.container === "list" ? `- item${eol}${eol}` : "";
    const head = `Intro${eol}${eol}${lead}${prefix}${input.marker}${input.lang}${eol}`;
    const tail = input.closed ? `${eol}${prefix}${input.marker}${eol}${eol}Outro` : "";
    const wrap = (each: string) => (each === "" ? prefix.trimEnd() : prefix + each);
    const source = `${head}${body.map(wrap).join(eol)}${tail}`;
    const blocks = yield* blocksOf(source);
    if (diagramFences(blocks).length !== 1) return true;
    const text = after.join("\n");
    const result = yield* spliceFence(source, 0, text);
    expect(result).toBeDefined();
    if (result === undefined) return false;
    const read = yield* blocksOf(result);
    expect(result.startsWith(head)).toBe(true);
    expect(result.endsWith(tail)).toBe(true);
    expect(diagramFences(read)).toStrictEqual([text]);
    expect(same(blanked(read), blanked(blocks))).toBe(true);
    return true;
  });

describe("spliceFence", () => {
  it.effect(
    "keeps every other line of the reply, and the fence is read back with exactly the new text",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asMermaid(
          models,
          Effect.gen(function* () {
            const result = yield* Arbitrary.checkEffect(Arbitrary.schema(Input), attempt, {
              runs: config.arbitrary.runs,
              size: config.arbitrary.size,
              seed: config.arbitrary.seed,
              replay: config.arbitrary.replay,
            });
            expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
          }),
        );
      }),
    config.timeout,
  );

  it.effect("refuses a text with a line that closes the fence early", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const source = "Intro\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\nOutro";
      const result = yield* asMermaid(
        models,
        spliceFence(source, 0, "flowchart TD\n```\n  A --> B"),
      );
      expect(result).toBeUndefined();
    }),
  );

  it.effect("changes the second of two identical fences when only that one is asked for", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const one = "```mermaid\nx\n```";
      const result = yield* asMermaid(models, spliceFence(`${one}\n\n${one}`, 1, "y"));
      expect(result).toBe(`${one}\n\n\`\`\`mermaid\ny\n\`\`\``);
    }),
  );
});
