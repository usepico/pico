import { spawnSync } from "node:child_process";
import * as DateTime from "effect/DateTime";
import { newestVersion, publishedVersion } from "./release/published.ts";

const git = (...args: ReadonlyArray<string>) => {
  const run = spawnSync("git", args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  return run.stdout.trim();
};

const tags = git("tag", "--list").split("\n");
const newest = newestVersion(tags);

const nothingNew = (tag: string): string | undefined => {
  if (git("rev-parse", "HEAD^{tree}") === git("rev-parse", `${tag}^{tree}`))
    return `nothing new since ${tag}: this checkout has the same files`;
  const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", "HEAD", `${tag}^{commit}`]);
  if (ancestor.status === 0) return `nothing new since ${tag}: this commit is part of it`;
  if (ancestor.status !== 1) throw new Error(`git merge-base failed for ${tag}`);
  return undefined;
};

const matched = newest === undefined ? undefined : nothingNew(newest);
console.log(`version=${publishedVersion(DateTime.nowUnsafe(), tags)}`);
console.log(`skip=${matched !== undefined}`);
console.log(`reason=${matched ?? ""}`);
