import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkLayout } from "../check-layout.ts";
import { withReadmes } from "../test/readmes.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "line-caps-"));
  roots.push(root);
  const all = { "package.json": `{ "workspaces": ["packages/*"] }`, ...withReadmes(files) };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

const code = (lines: number) =>
  Array.from({ length: lines }, (_, i) => `export const line${i} = ${i};\n`).join("");

const padding = `
// a line comment
/* a block comment
   on two lines */
/** a doc comment */

`;

it("fails a test file over 600 code lines with the steps to shrink it, whatever comment it carries", () => {
  expect(
    check({
      "packages/kernel/src/pico-db.test.ts": `// oxlint-disable max-lines\n/* check-layout-disable */\n${code(601)}${padding}`,
    }),
  ).toEqual([
    `packages/kernel/src/pico-db.test.ts has 601 lines; a test file may have 600 (blank and comment lines not counted).
Shrink it in this order, in its own commit:
1. Delete a test whose behavior another test already pins.
2. Move setup and fixture data that tests share into the package's test/ helpers.
3. Split the file by behavior group, and name each file for its group.
4. If one group alone is over 600, split the source concept it tests.
Prove nothing was lost: bun run split-proof for moved tests, bun run mutate run before and after for deleted ones.
Do not raise the limit or add a disable comment.`,
  ]);
});

it("fails a source file over 300 code lines with the steps to split it by concept", () => {
  expect(check({ "scripts/check-deps.ts": `${padding}${code(301)}` })).toEqual([
    `scripts/check-deps.ts has 301 lines; a source file may have 300 (blank and comment lines not counted).
Split it in its own commit:
1. Split the file by concept, one concept per file, and name each file for its concept.
2. Put files that serve one larger concept in a directory named for it, with their tests.
3. Keep a small helper with its only caller while that file is under the limit.
4. Never split it by length into numbered parts.
Do not raise the limit or add a disable comment.`,
  ]);
});

it("passes files at their cap however many blank and comment lines they hold, and counts a test/ helper as test code", () => {
  expect(
    check({
      "packages/kernel/src/store.ts": `${code(300)}${padding.repeat(50)}`,
      "packages/kernel/src/store.test.ts": `${padding.repeat(50)}${code(600)}`,
      "packages/kernel/test/fixtures.ts": code(600),
      "scripts/check-deps.tsx": `${code(299)}export const note = "// not a comment";\n`,
    }),
  ).toEqual([]);
});

it("counts a line that holds code and a comment as code", () => {
  expect(
    check({ "packages/kernel/src/store.ts": `${code(300)}export const extra = 1; // trailing\n` }),
  ).toEqual([expect.stringMatching(/^packages\/kernel\/src\/store\.ts has 301 lines; /u)]);
});
