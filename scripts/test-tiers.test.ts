import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const testFile = /\.test\.tsx?$/u;
const largeFile = /\.large\.test\.tsx?$/u;

const run = (command: string, args: readonly string[]): string => {
  const result = spawnSync(command, args, { cwd: repo, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
};

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })),
);
const decodeListed = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ file: Schema.String }))),
);

it("runs every test file but the large ones from test:all, which filters nothing", () => {
  const { scripts } = decodeManifest(readFileSync(join(repo, "package.json"), "utf8"));
  expect(scripts["test:all"]).toBe("bun --bun run vitest run");

  const tests = run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    .split("\0")
    .filter((path) => testFile.test(path) && existsSync(join(repo, path)));
  const real = realpathSync(repo);
  const listed = decodeListed(
    run(process.execPath, ["--bun", "run", "vitest", "list", "--filesOnly", "--json"]),
  ).map(({ file }) => relative(real, file));
  expect(listed.toSorted()).toEqual(tests.filter((path) => !largeFile.test(path)).toSorted());
  expect(
    tests.filter((path) => largeFile.test(path)),
    "No command runs large tests yet: the first one adds a vitest project and a command for large tests that only ci runs, and extends this test to check it.",
  ).toEqual([]);
}, 60_000);
