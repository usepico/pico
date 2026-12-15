import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { packageNames } from "./package-names.ts";

const repo = dirname(import.meta.dirname);

it("names every package under packages/ and plugins/ @usepico/<directory>, and no tracked file names the retired scope", () => {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8" });
  expect(listed.status, listed.stderr).toBe(0);
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(repo, path)));
  expect(packageNames(repo, files).map(({ message }) => message)).toEqual([]);
});
