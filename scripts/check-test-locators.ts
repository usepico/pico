import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { parse } from "@babel/parser";
import { type Node, traverseFast } from "@babel/types";

const exemptFile = "scripts/test-locators-exempt.txt";
const largeFile = /\.large\.test\.tsx?$/u;
const helperDir = /(?:^|\/)test\//u;
const sourceFile = /\.tsx?$/u;

const positionalCalls = new Set(["first", "last", "nth"]);
const selectorCalls = new Set([
  "locator",
  "querySelector",
  "querySelectorAll",
  "waitForSelector",
  "closest",
  "$",
  "$$",
]);
const positionalSelector =
  /:(?:nth-child|nth-last-child|first-child|last-child|nth-of-type|nth-last-of-type|first-of-type|last-of-type|nth-match)\b|(?:^|>>\s*)nth=|^\s*(?:xpath=|\.\.|\/\/)/u;

const useTestId = `use a test id instead: page.getByTestId("workspaces-ui/session-row"), where the plugin that draws the element sets data-testid="<plugin dir>/<what it is>". To pick one of several, filter by its content, .filter({ hasText: "..." }), or by an id it already has, .and(page.locator('[data-session="..."]')). To check an order, read the whole list, allInnerTexts(), and compare it (AGENTS.md, Tests).`;

const exemptPaths = (root: string): ReadonlySet<string> => {
  const path = join(root, exemptFile);
  return new Set(
    existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "" && !line.startsWith("#"))
      : [],
  );
};

const parsed = (text: string) =>
  parse(text, { sourceType: "module", plugins: ["typescript", "jsx"], errorRecovery: true });

const relativeImports = (path: string, ast: ReturnType<typeof parsed>): ReadonlyArray<string> => {
  const found: string[] = [];
  traverseFast(ast.program, (node) => {
    if (
      (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration") &&
      node.source?.value.startsWith(".")
    )
      found.push(normalize(join(dirname(path), node.source.value)));
  });
  return found;
};

// The large tests, and the helpers under a test/ directory that they import through relative paths.
const coveredFiles = (
  root: string,
  files: ReadonlyArray<string>,
): ReadonlyMap<string, ReturnType<typeof parsed>> => {
  const known = new Set(files);
  const covered = new Map<string, ReturnType<typeof parsed>>();
  const visit = (path: string): void => {
    if (covered.has(path)) return;
    const ast = parsed(readFileSync(join(root, path), "utf8"));
    covered.set(path, ast);
    for (const target of relativeImports(path, ast)) {
      const helper = [target, `${target}.ts`, `${target}.tsx`].find((each) => known.has(each));
      if (helper !== undefined && helperDir.test(helper) && sourceFile.test(helper)) visit(helper);
    }
  };
  for (const path of files) if (largeFile.test(path)) visit(path);
  return covered;
};

const staticText = (node: Node): string => {
  const parts: string[] = [];
  traverseFast(node, (inner) => {
    if (inner.type === "StringLiteral") parts.push(inner.value);
    if (inner.type === "TemplateElement") parts.push(inner.value.cooked ?? inner.value.raw);
  });
  return parts.join("");
};

const effectNamespaces = (ast: ReturnType<typeof parsed>): ReadonlySet<string> => {
  const names = new Set<string>();
  traverseFast(ast.program, (node) => {
    if (node.type === "ImportDeclaration" && /^effect(?:\/|$)/u.test(node.source.value))
      for (const specifier of node.specifiers) names.add(specifier.local.name);
  });
  return names;
};

const picksIn = (path: string, ast: ReturnType<typeof parsed>): ReadonlyArray<string> => {
  const effect = effectNamespaces(ast);
  const problems: string[] = [];
  traverseFast(ast.program, (node) => {
    if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return;
    const { callee } = node;
    if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return;
    const { object, property } = callee;
    if (callee.computed || property.type !== "Identifier") return;
    if (object.type === "Identifier" && effect.has(object.name)) return;
    const where = `${path}:${node.loc?.start.line ?? 1}`;
    if (
      property.name === "nth" ||
      (positionalCalls.has(property.name) && node.arguments.length === 0)
    )
      problems.push(
        `${where} picks an element by position with .${property.name}(${property.name === "nth" ? "..." : ""}); ${useTestId}`,
      );
    else if (selectorCalls.has(property.name)) {
      const selector = node.arguments[0];
      const text = selector === undefined ? "" : staticText(selector);
      if (positionalSelector.test(text))
        problems.push(
          `${where} picks an element by position or page structure with the selector ${JSON.stringify(text)}; ${useTestId}`,
        );
    }
  });
  return problems;
};

export const checkTestLocators = (
  root: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const exempt = exemptPaths(root);
  return [...coveredFiles(root, files)].flatMap(([path, ast]) =>
    exempt.has(path) ? [] : picksIn(path, ast),
  );
};

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) {
    console.error(`check-test-locators: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && sourceFile.test(path) && existsSync(join(root, path)));
  const problems = checkTestLocators(root, files);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
