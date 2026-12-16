import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkLayout } from "./check-layout.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "export-lists-"));
  roots.push(root);
  const all = { "package.json": `{ "workspaces": { "packages": ["packages/*"] } }`, ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

const api = {
  "packages/api/package.json": `{ "name": "@usepico/api", "exports": { ".": "./src/index.ts", "./testing": "./src/testing.ts" } }`,
  "packages/api/src/index.ts": `export { Json } from "effect/Schema";
export * from "./a.ts";
export { b as renamed, type B } from "./b.ts";
export { "b" as quoted } from "./b.ts";
export * as ns from "./a.ts";
import { c } from "./c.ts";
export { c };
export { type Outcome } from "./b.ts";
export const local = 1;
export function run() {}
export interface Shape {}
export enum Color {
  Red,
}
export namespace Outer.Inner {
  export const deep = 1;
}
`,
  "packages/api/src/a.ts": `export const a = 1;\nexport class A {}\nexport default 1;\n`,
  "packages/api/src/b.ts": `export const b = 1;\nexport interface B {}\nexport const Outcome = 1;\nexport type Outcome = number;\n`,
  "packages/api/src/c.ts": `export function c() {}\n`,
  "packages/api/src/testing.ts": `export { S1 } from "./s1.ts";\n`,
  "packages/api/src/s1.ts": `export const S1 = {};\n`,
};

const list = `# bun run exports writes this list of the names each package.json "exports" entry exports.
. A class
. B interface
. Color enum
. Json from effect/Schema
. Outcome type-only const+type
. Outer namespace
. Shape interface
. a const
. c function
. local const
. ns namespace
. quoted const
. renamed const
. run function
./testing S1 const
`;

it("passes a list that names each export of each entry with its kind, following relative re-exports", () => {
  expect(check({ ...api, "packages/api/exports.txt": list })).toEqual([]);
});

it("marks a name type-only when export type * or a dependency's type re-export brings it", () => {
  expect(
    check({
      ...api,
      "packages/api/src/index.ts": `${api["packages/api/src/index.ts"]}export type * from "./t.ts";
export { type Schema } from "effect/Schema";
`,
      "packages/api/src/t.ts": `export const T = 1;\nexport interface U {}\n`,
      "packages/api/exports.txt": list.replace(
        ". Shape interface\n",
        ". Schema type-only from effect/Schema\n. Shape interface\n. T type-only const\n. U interface\n",
      ),
    }),
  ).toEqual([]);
});

it("resolves star exports as modules do: an explicit export wins, and two that bind a name differently export none", () => {
  expect(
    check({
      ...api,
      "packages/api/src/index.ts": `${api["packages/api/src/index.ts"]}export * from "./d.ts";
export * from "./e.ts";
export * from "./w1.ts";
export * from "./w2.ts";
`,
      "packages/api/src/thing.ts": `export default class Thing {}\nexport { Thing };\n`,
      "packages/api/src/w1.ts": `export { default as Shared } from "./thing.ts";\n`,
      "packages/api/src/w2.ts": `export { Thing as Shared } from "./thing.ts";\n`,
      "packages/api/src/d.ts": `export type local = string;\nexport * from "./a.ts";\nexport const dup = 1;\n`,
      "packages/api/src/e.ts": `export { a } from "./a.ts";\nexport type * from "./a.ts";\nexport const dup = 2;\n`,
      "packages/api/exports.txt": list.replace(
        ". Shape interface\n",
        ". Shape interface\n. Shared class\n",
      ),
    }),
  ).toEqual([]);
});

it("fails a list that is stale or missing, and names the command that writes it", () => {
  expect(
    check({ ...api, "packages/api/exports.txt": list.replace(". run function\n", "") }),
  ).toEqual([
    "packages/api/exports.txt is stale; run bun run exports and commit the list with the change to the exports of packages/api.",
  ]);
  expect(check(api)).toEqual([
    "packages/api/exports.txt is missing; run bun run exports and commit the list with the change to the exports of packages/api.",
  ]);
});

it("fails a list kept for a package without exports, and needs none for it", () => {
  const plain = { "packages/plain/package.json": `{ "name": "@usepico/plain" }` };
  expect(check(plain)).toEqual([]);
  expect(check({ ...plain, "packages/plain/exports.txt": list })).toEqual([
    'packages/plain/exports.txt lists exports, but packages/plain/package.json has no "exports"; run bun run exports to remove it.',
  ]);
});

it("fails an entry whose names it cannot know instead of skipping them", () => {
  expect(
    check({
      ...api,
      "packages/api/src/testing.ts": `export * from "effect/Schema";\n`,
      "packages/api/exports.txt": list,
    }),
  ).toEqual([
    "packages/api: bun run exports cannot list its exports: packages/api/src/testing.ts has export * from effect/Schema, whose names this list cannot know; re-export each name by name.",
  ]);
  expect(
    check({
      ...api,
      "packages/api/src/testing.ts": `export import S1 = require("./s1.ts");\n`,
      "packages/api/exports.txt": list,
    }),
  ).toEqual([
    "packages/api: bun run exports cannot list its exports: packages/api/src/testing.ts has a TSImportEqualsDeclaration, which this list cannot read.",
  ]);
  expect(
    check({
      ...api,
      "packages/api/package.json": `{ "name": "@usepico/api", "exports": { ".": "./src/index.ts", "./*": "./src/*.ts" } }`,
      "packages/api/exports.txt": list,
    }),
  ).toEqual([
    "packages/api/package.json exports the pattern ./*, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
    "packages/api/package.json exports the pattern ./src/*.ts, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
    "packages/api: bun run exports cannot list its exports: packages/api exports ./* as the pattern packages/api/src/*.ts, whose files a list cannot name.",
  ]);
});
