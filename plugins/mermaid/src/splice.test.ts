import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { diagramFences, mapDiagramFences } from "@usepico/mermaid-ui/api";
import { spliceFence } from "@usepico/mermaid/splice";
import { scriptedModels } from "@usepico/models/testing";
import { asMermaid, blocksOf } from "../test/mermaid.ts";

interface Template {
  readonly name: string;
  readonly head: string;
  readonly lead: string;
  readonly blank: string;
  readonly close: string;
}

const templates: ReadonlyArray<Template> = [
  { name: "no container", head: "```mermaid", lead: "", blank: "", close: "```" },
  { name: "list item own line", head: "- ```mermaid", lead: "  ", blank: "", close: "  ```" },
  {
    name: "list item later paragraph",
    head: "- item\n\n  ```mermaid",
    lead: "  ",
    blank: "",
    close: "  ```",
  },
  {
    name: "wide ordered marker",
    head: "10. ```mermaid",
    lead: "    ",
    blank: "",
    close: "    ```",
  },
  { name: "quote", head: "> ```mermaid", lead: "> ", blank: ">", close: "> ```" },
  { name: "quote in a list", head: "- > ```mermaid", lead: "  > ", blank: "  >", close: "  > ```" },
  { name: "list with tabs", head: "- ```mermaid", lead: "\t", blank: "", close: "\t```" },
  { name: "quote with tabs", head: "> ```mermaid", lead: "> \t", blank: ">", close: "> ```" },
  { name: "uneven fence indent", head: "  ```mermaid", lead: " ", blank: "", close: "  ```" },
  { name: "tilde fence", head: "~~~Mermaid", lead: "", blank: "", close: "~~~" },
];

// Each line of the text: how far it is indented beyond the container's lead, and its content. A blank
// line keeps trailing spaces in the source.
const body = [
  { extra: "", content: "flowchart TD" },
  { extra: "  ", content: "A[x] --> B" },
  { extra: "", content: "" },
  { extra: "    ", content: "D --> E  " },
  { extra: "\t", content: "F --> G" },
] as const;

interface Edit {
  readonly name: string;
  readonly change: (text: ReadonlyArray<string>) => ReadonlyArray<string>;
  // Old line index to new line index of the lines the edit leaves alone.
  readonly same: (text: ReadonlyArray<string>) => ReadonlyArray<readonly [number, number]>;
}

const all = (count: number, skip: ReadonlyArray<number>) =>
  Array.from({ length: count }, (_, at) => at).filter((at) => !skip.includes(at));

const edits: ReadonlyArray<Edit> = [
  {
    name: "one line changed",
    change: (text) => text.map((line, at) => (at === 1 ? line.replace("A[x]", 'A["x"]') : line)),
    same: ({ length: count }) => all(count, [1]).map((at) => [at, at] as const),
  },
  {
    name: "first and last line changed",
    change: (text) =>
      text.map((line, at) => (at === 0 || at === text.length - 1 ? `${line}!` : line)),
    same: ({ length: count }) => all(count, [0, count - 1]).map((at) => [at, at] as const),
  },
  {
    name: "two lines added after the first",
    change: (text) => [text[0] ?? "", "%% one", "  two", ...text.slice(1)],
    same: ({ length: count }) => all(count, []).map((at) => [at, at === 0 ? 0 : at + 2] as const),
  },
  {
    name: "a line added at the end",
    change: (text) => [...text, "H --> I"],
    same: ({ length: count }) => all(count, []).map((at) => [at, at] as const),
  },
  {
    name: "a middle line removed",
    change: (text) => text.filter((_, at) => at !== 1),
    same: ({ length: count }) => all(count, [1]).map((at) => [at, at < 1 ? at : at - 1] as const),
  },
  {
    name: "the last line removed",
    change: (text) => text.slice(0, -1),
    same: ({ length: count }) => all(count - 1, []).map((at) => [at, at] as const),
  },
  {
    name: "line 1 changed and a line added after a later unchanged line",
    change: (text) => [
      text[0] ?? "",
      (text[1] ?? "").replace("A[x]", 'A["x"]'),
      ...text.slice(2, 4),
      "X --> Y",
      ...text.slice(4),
    ],
    same: () => [
      [0, 0],
      [2, 2],
      [3, 3],
      [4, 5],
    ],
  },
  {
    name: "line 1 changed and a later line removed",
    change: (text) => [
      text[0] ?? "",
      (text[1] ?? "").replace("A[x]", 'A["x"]'),
      ...text.slice(2, 3),
      ...text.slice(4),
    ],
    same: () => [
      [0, 0],
      [2, 2],
      [4, 3],
    ],
  },
  {
    name: "every line changed",
    change: (text) => text.map((line) => `${line}!`),
    same: () => [],
  },
  {
    name: "indentation removed",
    change: (text) => text.map((line) => line.trimStart()),
    same: (text) =>
      text.flatMap((line, at) => (line === line.trimStart() ? [[at, at] as const] : [])),
  },
];

const sources = (template: Template, ending: string) => {
  const lines = body.map(({ extra, content }) =>
    content === "" ? `${template.blank}  ` : `${template.lead}${extra}${content}`,
  );
  const head = `Intro${ending}${ending}${template.head.replaceAll("\n", ending)}${ending}`;
  const tail = `${ending}${template.close}${ending}${ending}Outro`;
  return { lines, head, tail, source: head + lines.join(ending) + tail };
};

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const blanked = (blocks: Parameters<typeof mapDiagramFences>[0]) =>
  mapDiagramFences(blocks, () => "");

const lead = (raw: string, text: string) => raw.slice(0, raw.length - text.trimStart().length);

describe("spliceFence", () => {
  for (const template of templates)
    for (const ending of ["\n", "\r\n"])
      for (const edit of edits)
        it.effect(
          `in ${template.name} with ${JSON.stringify(ending)}, when ${edit.name}, keeps every byte outside the changed lines and reads back as the new text`,
          () =>
            Effect.gen(function* () {
              const models = yield* scriptedModels;
              yield* asMermaid(
                models,
                Effect.gen(function* () {
                  const { lines, head, tail, source } = sources(template, ending);
                  const blocks = yield* blocksOf(source);
                  expect(diagramFences(blocks)).toHaveLength(1);
                  const text = (diagramFences(blocks)[0] ?? "").split("\n");
                  expect(text).toHaveLength(body.length);
                  const after = edit.change(text);
                  const result = yield* spliceFence(source, 0, after.join("\n"));
                  expect(result).toBeDefined();
                  if (result === undefined) return;
                  const read = yield* blocksOf(result);
                  expect(diagramFences(read)).toStrictEqual([after.join("\n")]);
                  expect(same(blanked(read), blanked(blocks))).toBe(true);
                  expect(result.startsWith(head)).toBe(true);
                  expect(result.endsWith(tail)).toBe(true);
                  const written = result
                    .slice(head.length, result.length - tail.length)
                    .split(ending);
                  for (const [from, to] of edit.same(text)) expect(written[to]).toBe(lines[from]);
                  if (edit.name === "one line changed")
                    expect(written[1]).toBe(`${lead(lines[1] ?? "", text[1] ?? "")}A["x"] --> B`);
                }),
              );
            }),
        );

  it.effect("keeps the tabs and the lines of a list item, a quote and an uneven fence", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const cases = [
        "before\n\n- ```mermaid\n\tflowchart TD\n\t\tA[send (retry)] --> B[Done]\n\t```\n\nafter",
        "before\n\n> ```mermaid\n> flowchart TD\n> \tA[send (retry)] --> B[Done]\n> ```\n\nafter",
        "  ```mermaid\n flowchart TD\n    A[send (retry)] --> B[Done]\n  ```",
      ];
      yield* asMermaid(
        models,
        Effect.gen(function* () {
          for (const source of cases) {
            const text = diagramFences(yield* blocksOf(source))[0] ?? "";
            const after = text.replace("A[send (retry)]", 'A["send (retry)"]');
            const result = yield* spliceFence(source, 0, after);
            expect(result).toBe(source.replace("A[send (retry)]", 'A["send (retry)"]'));
          }
        }),
      );
    }),
  );

  describe("a fix that also adds or removes lines, in a fence with uneven leads", () => {
    const fixed = '  A["send (retry)"] --> B';
    const cases = [
      {
        name: "a line added before a kept line and an old line removed",
        source: [
          "  ```mermaid",
          " flowchart TD",
          "    A[send (retry)] --> B",
          "   C --> D",
          "  E --> F",
          " %% remove",
          "    I --> J",
          "  ```",
        ],
        answer: ["flowchart TD", fixed, " C --> D", "%% added", "E --> F", "  I --> J"],
        stored: [
          "  ```mermaid",
          " flowchart TD",
          '    A["send (retry)"] --> B',
          "   C --> D",
          "  %% added",
          "  E --> F",
          "    I --> J",
          "  ```",
        ],
      },
      {
        name: "one changed line in a gap of one",
        source: ["  ```mermaid", " flowchart TD", " A --> B", "  ```"],
        answer: ["flowchart TD", "A --> C"],
        stored: ["  ```mermaid", " flowchart TD", " A --> C", "  ```"],
      },
      {
        name: "one changed line in place of two",
        source: ["  ```mermaid", " flowchart TD", " X1", " X2", " Z --> W", "  ```"],
        answer: ["flowchart TD", "Y", "Z --> W"],
        stored: ["  ```mermaid", " flowchart TD", "  Y", " Z --> W", "  ```"],
      },
      {
        name: "a repeated line moved and a line added",
        source: [
          "  ```mermaid",
          " flowchart TD",
          "    A[send (retry)] --> B",
          " C --> D",
          " %% repeat",
          "    I --> J",
          "  ```",
        ],
        answer: [
          "flowchart TD",
          fixed,
          "%% repeat",
          "C --> D",
          "%% repeat",
          "%% another",
          "  I --> J",
        ],
        stored: [
          "  ```mermaid",
          " flowchart TD",
          '    A["send (retry)"] --> B',
          "  %% repeat",
          " C --> D",
          " %% repeat",
          "  %% another",
          "    I --> J",
          "  ```",
        ],
      },
    ];
    for (const one of cases)
      it.effect(`keeps the source bytes of every kept line: ${one.name}`, () =>
        Effect.gen(function* () {
          const models = yield* scriptedModels;
          const result = yield* asMermaid(
            models,
            spliceFence(one.source.join("\n"), 0, one.answer.join("\n")),
          );
          expect(result).toBe(one.stored.join("\n"));
        }),
      );

    it.effect(
      "a second identical fence is changed alone, and a rejected first candidate costs it nothing",
      () =>
        Effect.gen(function* () {
          const models = yield* scriptedModels;
          const copy = [
            "  ```mermaid",
            " flowchart TD",
            "    A[send (retry)] --> B",
            " C --> D",
            " %% remove",
            "    I --> J",
            "  ```",
          ];
          const source = [...copy, "", ...copy].join("\n");
          const answer = ["flowchart TD", fixed, "C --> D", "%% one", "%% two", "  I --> J"].join(
            "\n",
          );
          const result = yield* asMermaid(models, spliceFence(source, 1, answer));
          expect(result).toBe(
            [
              ...copy,
              "",
              "  ```mermaid",
              " flowchart TD",
              '    A["send (retry)"] --> B',
              " C --> D",
              "  %% one",
              "  %% two",
              "    I --> J",
              "  ```",
            ].join("\n"),
          );
        }),
    );
  });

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
