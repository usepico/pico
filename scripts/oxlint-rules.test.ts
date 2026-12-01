import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Runs oxlint with the repo's .oxlintrc.json over the given files and returns one
// "<file>:<line> <restricted name> <rule>" line per problem.
const lint = (files: Record<string, string>): readonly string[] => {
  const root = mkdtempSync(join(tmpdir(), "oxlint-rules-"));
  roots.push(root);
  copyFileSync(join(repo, ".oxlintrc.json"), join(root, ".oxlintrc.json"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const result = Bun.spawnSync([join(repo, "node_modules", ".bin", "oxlint"), "-f", "unix"], {
    cwd: root,
  });
  return result.stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const match = /^(.+?):(\d+):\d+: '([^']+)'.*\[\w+\/(.+)\]$/u.exec(line);
      return match === null ? [] : [`${match[1]}:${match[2]} ${match[3]} ${match[4]}`];
    });
};

it("bans module mocks, spies and assertions that a function was called", () => {
  expect(
    lint({
      "src/loop.test.ts": `import { expect, it, vi } from "vitest";
vi.mock("./loop.ts");
vi.doMock("./loop.ts");
it("runs", () => {
  const fake = vi.fn();
  const spy = vi.spyOn(console, "log");
  expect(fake).toHaveBeenCalled();
  expect(fake).not.toHaveBeenCalledWith(1);
  expect(fake).toHaveBeenCalledTimes(1);
  expect(spy).toHaveBeenNthCalledWith(1, "a");
  expect(spy).toHaveBeenLastCalledWith("a");
  expect(fake).toBeCalled();
  expect(fake.mock.calls).toEqual([[1]]);
});
`,
    }),
  ).toEqual([
    "src/loop.test.ts:2 vi.mock eslint(no-restricted-properties)",
    "src/loop.test.ts:3 vi.doMock eslint(no-restricted-properties)",
    "src/loop.test.ts:6 vi.spyOn eslint(no-restricted-properties)",
    "src/loop.test.ts:7 toHaveBeenCalled eslint(no-restricted-properties)",
    "src/loop.test.ts:8 toHaveBeenCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:9 toHaveBeenCalledTimes eslint(no-restricted-properties)",
    "src/loop.test.ts:10 toHaveBeenNthCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:11 toHaveBeenLastCalledWith eslint(no-restricted-properties)",
    "src/loop.test.ts:12 toBeCalled eslint(no-restricted-properties)",
  ]);
}, 30_000);

it("bans the effect barrel and area barrels, and passes one namespace per module", () => {
  expect(
    lint({
      "src/store.ts": `import { Effect } from "effect";
import * as Sql from "effect/sql";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schema from "effect/Schema";
export * from "effect/reactivity";
export const late = () => import("effect");
export const all = [Effect, Sql, SqlClient, Schema];
`,
    }),
  ).toEqual([
    "src/store.ts:1 effect eslint(no-restricted-imports)",
    "src/store.ts:2 effect/sql eslint(no-restricted-imports)",
    "src/store.ts:5 effect/reactivity eslint(no-restricted-imports)",
    "src/store.ts:6 effect eslint(no-restricted-imports)",
  ]);
}, 30_000);
