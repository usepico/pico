import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { type MemberExpression, type Node, type Program, traverseFast } from "@babel/types";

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

type Aliases = ReadonlyMap<string, string>;

const aliasesOf = (program: Program): Aliases =>
  new Map(
    program.body.flatMap((statement) =>
      statement.type === "ImportDeclaration"
        ? statement.specifiers.flatMap((specifier): Array<[string, string]> =>
            specifier.type === "ImportSpecifier" && specifier.imported.type === "Identifier"
              ? [[specifier.local.name, specifier.imported.name]]
              : [],
          )
        : [],
    ),
  );

const propertyOf = (node: MemberExpression) =>
  node.computed
    ? node.property.type === "StringLiteral"
      ? node.property.value
      : undefined
    : node.property.type === "Identifier"
      ? node.property.name
      : undefined;

const nameOf = (node: Node | null | undefined, aliases: Aliases) =>
  node?.type === "Identifier"
    ? (aliases.get(node.name) ?? node.name)
    : node?.type === "MemberExpression"
      ? propertyOf(node)
      : undefined;

const isMember = (
  node: Node | null | undefined,
  object: string,
  property: string,
  aliases: Aliases,
): node is MemberExpression =>
  node?.type === "MemberExpression" &&
  propertyOf(node) === property &&
  nameOf(node.object, aliases) === object;

const isDeletedHook = (node: Node | null | undefined, aliases: Aliases) =>
  node?.type === "MemberExpression" &&
  propertyOf(node) === "deleted" &&
  isMember(node.object, "LoopApi", "hooks", aliases);

const factsOf = (path: string, text: string, facts: Facts) => {
  const ast = parse(text, {
    sourceType: "module",
    plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
    errorRecovery: true,
  });
  const aliases = aliasesOf(ast.program);
  traverseFast(ast.program, (node) => {
    if (node.type === "Identifier" && node.name === "SessionId") facts.sessionId = true;
    if (
      facts.storage === undefined &&
      (isMember(node, "Sqlite", "open", aliases) || isMember(node, "Paths", "data", aliases))
    )
      facts.storage = `${path}:${node.loc?.start.line ?? 1}`;
    if (
      node.type === "CallExpression" &&
      isMember(node.callee, "Hooks", "on", aliases) &&
      isDeletedHook(node.arguments[0], aliases)
    )
      facts.handler = true;
  });
};

const fix = "scripts/check-session-data.ts";

const factsOfPlugins = (root: string, files: ReadonlyArray<string>) => {
  const plugins = new Map<string, Facts>();
  for (const path of files) {
    const dir = pluginSource.exec(path)?.[1];
    if (dir === undefined || testFile.test(path)) continue;
    const facts = plugins.get(dir) ?? { storage: undefined, sessionId: false, handler: false };
    plugins.set(dir, facts);
    factsOf(path, readFileSync(join(root, path), "utf8"), facts);
  }
  return plugins;
};

const storesSessionData = (facts: Facts) => facts.storage !== undefined && facts.sessionId;

// The folder names of the plugins that keep data for a session, the exempt ones included.
export const storingPlugins = (root: string, files: ReadonlyArray<string>) =>
  [...factsOfPlugins(root, files)]
    .filter(([, facts]) => storesSessionData(facts))
    .map(([dir]) => dir)
    .sort((a, b) => a.localeCompare(b));

export const checkSessionData = (
  root: string,
  files: ReadonlyArray<string>,
  exemptions: Readonly<Record<string, string>> = exempt,
): ReadonlyArray<string> => {
  const plugins = factsOfPlugins(root, files);
  const problems: string[] = [];
  for (const [dir, facts] of [...plugins].sort(([a], [b]) => a.localeCompare(b))) {
    const stores = storesSessionData(facts);
    if (Object.hasOwn(exemptions, dir)) {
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
        `plugins/${dir} stores data (${facts.storage}) and uses SessionId, but registers no handler of pico/loop's deleted hook, so a deleted session's data stays behind. Register one: Hooks.on(LoopApi.hooks.deleted, ...), which deletes what the plugin keeps for the session and succeeds when it is already gone. If the plugin cleans up another way, or keeps nothing for a session, add it to exempt in ${fix} with the reason.`,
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
  if (process.argv.includes("--storing")) {
    console.log(JSON.stringify(storingPlugins(root, files)));
    process.exit(0);
  }
  const problems = checkSessionData(root, files);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
