import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { spliceFence } from "@usepico/mermaid/splice";
import { scriptedModels } from "@usepico/models/testing";
import { asMermaid, blocksOf } from "../test/mermaid.ts";

const containers = {
  none: { open: "```mermaid", lead: "", close: "```" },
  list: { open: "- ```mermaid", lead: "  ", close: "  ```" },
  quote: { open: "> ```mermaid", lead: "> ", close: "> ```" },
} as const;

const Line = Schema.Struct({
  extra: Schema.Literals(["", " ", "  ", "\t", "  \t"]),
  op: Schema.Literals(["keep", "change", "remove"]),
  insertBefore: Schema.Boolean,
});
const Case = Schema.Tuple([
  Schema.Literals(["none", "list", "quote"]),
  Schema.Literals(["\n", "\r\n"]),
  Schema.Array(Line).check(Schema.isMinLength(2), Schema.isMaxLength(7)),
]);

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const blanked = (blocks: Parameters<typeof mapDiagramFences>[0]) =>
  mapDiagramFences(blocks, () => "");

const tally = { accepted: 0, total: 0 };

describe("spliceFence on generated fences", () => {
  it.effect.prop(
    "keeps every byte outside the changed lines and reads back as the answer",
    [Case],
    withRerunHint(([[kind, ending, lines]]) =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        return yield* asMermaid(
          models,
          Effect.gen(function* () {
            const container = containers[kind];
            const raw = lines.map((line, at) => `${container.lead}${line.extra}n${at} --> m${at}`);
            const head = `Intro${ending}${ending}${container.open}${ending}`;
            const tail = `${ending}${container.close}${ending}${ending}Outro`;
            const source = head + raw.join(ending) + tail;
            const blocks = yield* blocksOf(source);
            const fences = diagramFences(blocks);
            expect(fences).toHaveLength(1);
            const text = (fences[0] ?? "").split("\n");
            expect(text).toHaveLength(lines.length);
            const answer: Array<string> = [];
            const kept: Array<readonly [number, number]> = [];
            for (const [at, line] of lines.entries()) {
              const old = text[at] ?? "";
              if (line.insertBefore) answer.push(`%% inserted ${at}`);
              if (line.op === "keep") {
                kept.push([at, answer.length]);
                answer.push(old);
              } else if (line.op === "change") answer.push(`${old} %% changed`);
            }
            if (answer.length === 0) return true;
            tally.total++;
            const result = yield* spliceFence(source, 0, answer.join("\n"));
            if (result === undefined) return true;
            tally.accepted++;
            const read = yield* blocksOf(result);
            expect(diagramFences(read)).toStrictEqual([answer.join("\n")]);
            expect(same(blanked(read), blanked(blocks))).toBe(true);
            expect(result.startsWith(head)).toBe(true);
            expect(result.endsWith(tail)).toBe(true);
            const written = result.slice(head.length, result.length - tail.length).split(ending);
            expect(written).toHaveLength(answer.length);
            for (const [from, to] of kept) expect(written[to]).toBe(raw[from]);
            return true;
          }),
        );
      }),
    ),
    property({ runs: 100, dailyRuns: 2_000, size: 30 }),
  );

  it("accepts nearly every generated case", () => {
    expect(tally.total).toBeGreaterThan(50);
    expect(tally.accepted / tally.total).toBeGreaterThan(0.95);
  });
});
