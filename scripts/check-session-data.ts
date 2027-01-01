import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { type Node, traverseFast } from "@babel/types";

// A plugin that keeps nothing for a session, or that cleans up through another path, is listed here
// with the code that makes it so. An entry that no longer applies fails the check.
const exempt: Readonly<Record<string, string>> = {
  transcript:
    "owns the entries and the delete itself: pico/transcript/delete removes a session's rows after the deleted hook has run",
  history:
    "plugins/history/src/forget.ts drops the messages of every session pico/transcript no longer lists, when it indexes and when it searches",
};

const testFile = /\.test\.tsx?$|\.type-test\.ts$|(?:^|\/)test\//u;
const pluginSource = /^plugins\/([^/]+)\/src\/.+\.tsx?$/u;

interface Facts {
  storage: string | undefined;
  sessionId: boolean;
  handler: boolean;
}

const isName = (node: Node | null | undefined, name: string) =>
  node?.type === "Identifier" && node.name === name;

const isMember = (node: Node | null | undefined, object: string, property: string) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  isName(node.object, object) &&
  isName(node.property, property);

const isDeletedHook = (node: Node | null | undefined) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  isName(node.property, "deleted") &&
  isMember(node.object, "LoopApi", "hooks");

const factsOf = (path: string, text: string, facts: Facts) => {
  const ast = parse(text, {
    sourceType: "module",
    plugins: ["typescript", "jsx"],
    errorRecovery: true,
  });
  traverseFast(ast.program, (node) => {
    if (node.type === "Identifier" && node.name === "SessionId") facts.sessionId = true;
    if (
      facts.storage === undefined &&
      (isMember(node, "Sqlite", "open") || isMember(node, "Paths", "data"))
    )
      facts.storage = `${path}:${node.loc?.start.line ?? 1}`;
    if (
      node.type === "CallExpression" &&
      isMember(node.callee, "Hooks", "on") &&
      isDeletedHook(node.arguments[0])
    )
      facts.handler = true;
  });
};

const fix = "scripts/check-session-data.ts";

export const checkSessionData = (
  root: string,
  files: ReadonlyArray<string>,
  exemptions: Readonly<Record<string, string>> = exempt,
): ReadonlyArray<string> => {
  const plugins = new Map<string, Facts>();
  for (const path of files) {
    const dir = pluginSource.exec(path)?.[1];
    if (dir === undefined || testFile.test(path)) continue;
    const facts = plugins.get(dir) ?? { storage: undefined, sessionId: false, handler: false };
    plugins.set(dir, facts);
    factsOf(path, readFileSync(join(root, path), "utf8"), facts);
  }
  const problems: string[] = [];
  for (const [dir, facts] of [...plugins].sort(([a], [b]) => a.localeCompare(b))) {
    const stores = facts.storage !== undefined && facts.sessionId;
    if (dir in exemptions) {
      if (facts.handler)
        problems.push(
          `plugins/${dir} is exempt in ${fix} but registers a handler of LoopApi.hooks.deleted; remove the exemption`,
        );
      else if (!stores)
        problems.push(
          `plugins/${dir} is exempt in ${fix} but no longer stores data with a SessionId; remove the exemption`,
        );
    } else if (stores && !facts.handler)
      problems.push(
        `plugins/${dir} stores data (${facts.storage}) and uses SessionId, but registers no handler of pico/loop's deleted hook, so a deleted session's data stays behind. Register one: Hooks.on(LoopApi.hooks.deleted, ...), which deletes what the plugin keeps for the session and succeeds when it is already gone. If the plugin cleans up another way, add it to exempt in ${fix} with the reason.`,
      );
  }
  for (const dir of Object.keys(exemptions))
    if (!plugins.has(dir))
      problems.push(
        `${fix} exempts plugins/${dir}, which has no source in plugins/${dir}/src; remove the exemption`,
      );
  return problems;
};

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) {
    console.error(`check-session-data: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const problems = checkSessionData(root, files);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
