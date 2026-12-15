import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkDeps } from "./check-deps.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const messages = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "package-names-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return checkDeps(root, Object.keys(files)).map(({ message }) => message);
};

const rule =
  "a package directly under packages/ or plugins/ is named @usepico/<its directory> (the package name rule in scripts/check-deps.ts)";
const retired = `@${"pico"}`;

it("passes packages named @usepico/<directory>, and leaves fixture packages deeper down to their own names", () => {
  expect(
    messages({
      "package.json": '{ "name": "pico" }',
      "packages/kernel-api/package.json": '{ "name": "@usepico/kernel-api" }',
      "plugins/files/package.json": '{ "name": "@usepico/files" }',
      "packages/host/test/fixtures/plugin-todo/package.json": '{ "name": "@acme/plugin-todo" }',
      "README.md": "Install @usepico/files, or write @acme/plugin-todo.\n",
    }),
  ).toEqual([]);
});

it("fails a package under packages/ or plugins/ whose name is not @usepico/<directory>, or that has no name", () => {
  expect(
    messages({
      "packages/kernel/package.json": '{ "name": "@usepico/core" }',
      "plugins/files/package.json": '{ "name": "@usepico/plugin-files" }',
      "plugins/loop/package.json": "{}",
    }),
  ).toEqual([
    `packages/kernel/package.json names the package @usepico/core, not @usepico/kernel: ${rule}`,
    `plugins/files/package.json names the package @usepico/plugin-files, not @usepico/files: ${rule}`,
    `plugins/loop/package.json names the package nothing, not @usepico/loop: ${rule}`,
  ]);
});

it("fails every line of any file that names a package in the retired scope, escaped in a regex too", () => {
  expect(
    messages({
      "AGENTS.md": `Build on ${retired}/kernel-api.\nThe @usepico scope is fine.\n`,
      "scripts/check.ts": `const name = /^${retired}\\/files$/u;\n`,
      "plugins/files/package.json": `{\n  "name": "@usepico/files",\n  "dependencies": { "${retired}/kernel-api": "workspace:*" }\n}\n`,
    }),
  ).toEqual([
    `AGENTS.md:1 names a package in the retired ${retired} scope: ${rule}`,
    `plugins/files/package.json:3 names a package in the retired ${retired} scope: ${rule}`,
    `scripts/check.ts:1 names a package in the retired ${retired} scope: ${rule}`,
  ]);
});

it("fails a binary file that names a package in the retired scope, and passes one that does not", () => {
  expect(
    messages({
      "assets/old.bin": `binary\0${retired}/files\0`,
      "assets/new.bin": "binary\0@usepico/files\0",
    }),
  ).toEqual([
    `assets/old.bin is a binary file that names a package in the retired ${retired} scope: ${rule}`,
  ]);
});
