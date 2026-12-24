import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkLayout } from "../check-layout.ts";
import { withReadmes } from "../test/readmes.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "directories-"));
  roots.push(root);
  const all = { "package.json": `{ "workspaces": ["packages/*"] }`, ...withReadmes(files) };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

const source = "export const a = 1;\n";
const numbered = (count: number, path: (at: number) => string) =>
  Object.fromEntries(Array.from({ length: count }, (_, at) => [path(at), source]));

describe("the number of files in a directory", () => {
  it("fails 16 source files directly in one directory with the steps to group them", () => {
    expect(
      check({
        ...numbered(15, (at) => `packages/host/src/part${at}.ts`),
        "packages/host/src/page.tsx": source,
      }),
    ).toEqual([
      `packages/host/src holds 16 source files directly; a directory may hold 15 (test files not counted).
Group them in their own commit:
1. Move files that serve one concept into a directory named for it, with their tests.
2. Leave the files that package.json exports, and those several groups share, where they are.
3. Never group by length, by kind of file or into numbered parts.
Do not raise the limit or exempt a directory.`,
    ]);
  });

  it("passes 15 source files beside any number of tests, in test/ directories and with more below", () => {
    expect(
      check({
        ...numbered(15, (at) => `packages/host/src/part${at}.ts`),
        ...numbered(16, (at) => `packages/host/src/part${at}.test.ts`),
        "packages/host/src/part.type-test.ts": source,
        "packages/host/src/style.css": "",
        ...numbered(15, (at) => `packages/host/src/boot/step${at}.ts`),
        ...numbered(16, (at) => `packages/host/test/fixture${at}.ts`),
      }),
    ).toEqual([]);
  });
});

describe("catch-all names", () => {
  it.each(["errors", "utils", "helpers", "types", "common", "shared", "misc", "lib"])(
    "fail as the name of a directory of source files and of a source file: %s",
    (name) => {
      expect(
        check({
          [`packages/host/src/${name}/x.ts`]: source,
          [`packages/host/src/${name}/deep/y.ts`]: source,
          [`packages/kernel/src/${name}.ts`]: source,
        }).toSorted(),
      ).toEqual([
        `packages/host/src/${name}: a directory named ${name} collects unrelated files; move each file to the directory of the concept it serves.`,
        `packages/kernel/src/${name}.ts: a file named ${name}.ts collects unrelated definitions; move each definition to the file of the concept it describes.`,
      ]);
    },
  );

  it("pass for a directory of test code, and inside a longer name", () => {
    expect(
      check({
        "packages/host/test/types/x.ts": source,
        "packages/host/src/types/x.type-test.ts": source,
        "packages/host/src/error-codes/x.ts": source,
      }),
    ).toEqual([]);
  });
});

describe("sibling directories", () => {
  const eachOther = (a: string, b: string, imports: readonly [string, string]) =>
    `${a} and ${b} import each other (type imports count):
  ${imports[0]}
  ${imports[1]}
Keep one direction only: move what both need into their parent directory or a directory of its own, or merge the two.`;

  it("fail when each imports the other, though no file is in a cycle", () => {
    expect(
      check({
        "packages/host/src/a/x.ts": `${source}import "../b/y.ts";\nimport "../b/more.ts";\n`,
        "packages/host/src/a/w.ts": source,
        "packages/host/src/b/y.ts": source,
        "packages/host/src/b/more.ts": source,
        "packages/host/src/b/z.ts": `import "../a/w.ts";\n`,
      }),
    ).toEqual([
      eachOther("packages/host/src/a", "packages/host/src/b", [
        "packages/host/src/a/x.ts:2 imports ../b/y.ts",
        "packages/host/src/b/z.ts:1 imports ../a/w.ts",
      ]),
    ]);
  });

  it("fail when one side imports only types, through the package's own name, or from further down", () => {
    expect(
      check({
        "packages/host/package.json": `{ "name": "@usepico/host", "exports": { "./w": "./src/a/w.ts" } }`,
        "packages/host/src/a/x.ts": `import type { Y } from "../b/deep/y.ts";\n`,
        "packages/host/src/a/w.ts": source,
        "packages/host/src/b/deep/y.ts": "export type Y = 1;\n",
        "packages/host/src/b/z.ts": `import { a } from "@usepico/host/w";\n`,
        "scripts/tiers/c/x.ts": `import "../d/y.ts";\n`,
        "scripts/tiers/d/y.ts": `import type { X } from "../c/x.ts";\n`,
      }),
    ).toEqual([
      eachOther("packages/host/src/a", "packages/host/src/b", [
        "packages/host/src/a/x.ts:1 imports ../b/deep/y.ts",
        "packages/host/src/b/z.ts:1 imports @usepico/host/w",
      ]),
      eachOther("scripts/tiers/c", "scripts/tiers/d", [
        "scripts/tiers/c/x.ts:1 imports ../d/y.ts",
        "scripts/tiers/d/y.ts:1 imports ../c/x.ts",
      ]),
    ]);
  });

  it("pass when one imports the other, when a parent and its child import each other, and when only a test closes the loop", () => {
    expect(
      check({
        "packages/host/src/a/x.ts": `import "../b/y.ts";\nimport "../main.ts";\nimport "./deep/v.ts";\n`,
        "packages/host/src/a/deep/v.ts": `import "../x.ts";\n`,
        "packages/host/src/b/y.ts": source,
        "packages/host/src/b/y.test.ts": `import "../a/x.ts";\n`,
        "packages/host/src/main.ts": `import "./a/x.ts";\n`,
      }),
    ).toEqual([]);
  });

  it("pass outside src/ and scripts/, as a package's src/ and build/ do", () => {
    expect(
      check({
        "packages/host/src/x.ts": `import "../build/y.ts";\n`,
        "packages/host/build/y.ts": `import "../src/x.ts";\n`,
      }),
    ).toEqual([]);
  });
});
