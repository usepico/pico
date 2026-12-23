import type { ParseResult } from "@babel/parser";
import type { File } from "@babel/types";

export const caps = { source: 300, test: 600 } as const;

export const withoutComments = (text: string, ast: ParseResult<File>): string => {
  const chars = text.split("");
  for (const { start, end } of ast.comments ?? [])
    for (let at = start ?? 0; at < (end ?? 0); at++) if (chars[at] !== "\n") chars[at] = " ";
  return chars.join("");
};

export const codeLines = (code: string): number =>
  code.split("\n").filter((line) => line.trim() !== "").length;

const testSteps = `Shrink it in this order, in its own commit:
1. Delete a test whose behavior another test already pins.
2. Move setup and fixture data that tests share into the package's test/ helpers.
3. Split the file by behavior group, and name each file for its group.
4. If one group alone is over ${caps.test}, split the source concept it tests.
Prove nothing was lost: bun run split-proof for moved tests, bun run mutate run before and after for deleted ones.
Do not raise the limit or add a disable comment.`;

const sourceSteps = `Split it in its own commit:
1. Split the file by concept, one concept per file, and name each file for its concept.
2. Put files that serve one larger concept in a directory named for it, with their tests.
3. Keep a small helper with its only caller while that file is under the limit.
4. Never split it by length into numbered parts.
Do not raise the limit or add a disable comment.`;

export const lineCapProblem = (path: string, lines: number, test: boolean): string | undefined => {
  const cap = test ? caps.test : caps.source;
  if (lines <= cap) return undefined;
  return `${path} has ${lines} lines; a ${test ? "test" : "source"} file may have ${cap} (blank and comment lines not counted).
${test ? testSteps : sourceSteps}`;
};
