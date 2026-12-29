import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkDeps } from "../check-deps.ts";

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
  "a package directly under packages/ or plugins/, the front end apps share in plugins/ui/page, or an app in plugins/ui/desktop or plugins/ui/mobile, is named @usepico/<its directories below packages/ or plugins/, joined with -> (the package name rule in scripts/check-deps.ts)";

it("passes packages named @usepico/<directory>, and leaves fixture packages deeper down to their own names", () => {
  expect(
    messages({
      "package.json": '{ "name": "pico" }',
      "packages/kernel-api/package.json": '{ "name": "@usepico/kernel-api" }',
      "plugins/files-tools/package.json": '{ "name": "@usepico/files-tools" }',
      "packages/host/test/fixtures/plugin-todo/package.json": '{ "name": "@acme/plugin-todo" }',
      "README.md": "Install @usepico/files-tools, or write @acme/plugin-todo.\n",
    }),
  ).toEqual([]);
});

it("fails a package under packages/ or plugins/ whose name is not @usepico/<directory>, or that has no name", () => {
  expect(
    messages({
      "packages/kernel/package.json": '{ "name": "@usepico/core" }',
      "plugins/files-tools/package.json": '{ "name": "@usepico/plugin-files" }',
      "plugins/loop/package.json": "{}",
    }),
  ).toEqual([
    `packages/kernel/package.json names the package @usepico/core, not @usepico/kernel: ${rule}`,
    `plugins/files-tools/package.json names the package @usepico/plugin-files, not @usepico/files-tools: ${rule}`,
    `plugins/loop/package.json names the package nothing, not @usepico/loop: ${rule}`,
  ]);
});

it("holds the desktop app in plugins/ui/desktop to @usepico/ui-desktop", () => {
  expect(
    messages({
      "plugins/ui/package.json": '{ "name": "@usepico/ui" }',
      "plugins/ui/desktop/package.json": '{ "name": "@usepico/desktop" }',
    }),
  ).toEqual([
    `plugins/ui/desktop/package.json names the package @usepico/desktop, not @usepico/ui-desktop: ${rule}`,
  ]);
});

it("holds the phone app in plugins/ui/mobile to @usepico/ui-mobile", () => {
  expect(messages({ "plugins/ui/mobile/package.json": '{ "name": "@usepico/mobile" }' })).toEqual([
    `plugins/ui/mobile/package.json names the package @usepico/mobile, not @usepico/ui-mobile: ${rule}`,
  ]);
});

it("holds the front end apps share in plugins/ui/page to @usepico/ui-page", () => {
  expect(
    messages({
      "plugins/ui/page/package.json": '{ "name": "@usepico/page" }',
    }),
  ).toEqual([
    `plugins/ui/page/package.json names the package @usepico/page, not @usepico/ui-page: ${rule}`,
  ]);
});
