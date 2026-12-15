// One-off codemod for the move from the old npm scope to @usepico: every first-party package becomes
// @usepico/<dir basename>, so plugin packages lose their plugin- prefix. Safe to rerun: it rewrites
// only text that still names the old scope, then regenerates bun.lock and formats.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = dirname(import.meta.dirname);
const self = "scripts/rename-scope.ts";
// Built from parts so this file never names the old scope itself.
const oldScope = `@${"pico"}`;
const prefixed = new RegExp(`${oldScope}(\\\\?/)plugin-`, "gu");
const bare = new RegExp(`${oldScope}\\b`, "gu");

const run = (command: string, args: ReadonlyArray<string>) => {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} exited ${result.status}`);
};

const listed = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
const files = listed.stdout
  .split("\0")
  .filter((path) => path !== "" && path !== "bun.lock" && path !== self);

const changed: string[] = [];
for (const file of files) {
  const path = join(root, file);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  const next = text.replace(prefixed, "@usepico$1").replace(bare, "@usepico");
  if (next === text) continue;
  writeFileSync(path, next);
  changed.push(file);
}
console.log(`rewrote ${changed.length} files`);

run("bun", ["install"]);
run("bun", ["run", "fmt"]);
