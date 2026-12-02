import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "@babel/parser";
import { traverseFast } from "@babel/types";
import { exportListProblems } from "./export-lists.ts";
import { codeLines, lineCapProblem } from "./line-caps.ts";
import { decodeManifest, type ExportTarget } from "./package-exports.ts";
import { type Parsed, serviceProblems } from "./service-files.ts";

const ownedImports: ReadonlyArray<{
  readonly module: string;
  readonly owners: ReadonlyArray<string>;
}> = [
  { module: "effect/sql/Migrator", owners: ["migrate.ts", "migrations/"] },
  { module: "@effect/sql-sqlite-bun", owners: ["database.ts"] },
];

const catchAllNames = new Set([
  "errors.ts",
  "utils.ts",
  "helpers.ts",
  "types.ts",
  "common.ts",
  "shared.ts",
  "misc.ts",
]);

const schemaSql =
  /\b(?:CREATE\s+(?:(?:TEMP|TEMPORARY|UNIQUE|VIRTUAL)\s+)?|ALTER\s+|DROP\s+)(?:TABLE|INDEX|TRIGGER|VIEW)\b/giu;

const sourceFile = /\.tsx?$/u;
const isTestCode = (path: string): boolean =>
  /\.test\.tsx?$/u.test(path) || /(?:^|\/)test\//u.test(path);

const segments = (path: string): ReadonlyArray<string> => path.split("/");
const basename = (path: string): string => segments(path).at(-1) ?? path;
const owns = (owner: string, path: string): boolean =>
  owner.endsWith("/")
    ? segments(path).slice(0, -1).includes(owner.slice(0, -1))
    : basename(path) === owner;

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

const schemaSqlProblems = (path: string, text: string): ReadonlyArray<string> =>
  segments(path).includes("migrations")
    ? []
    : [...text.matchAll(schemaSql)].map(
        (match) =>
          `${path}:${lineAt(text, match.index)} has schema SQL (${match[0].replace(/\s+/gu, " ")}); write it in a migration under a migrations/ directory.`,
      );

const ownedImportProblems = ({ path, ast }: Parsed): ReadonlyArray<string> => {
  const problems: string[] = [];
  const check = (specifier: string, line: number) => {
    const row = ownedImports.find(
      ({ module }) => specifier === module || specifier.startsWith(`${module}/`),
    );
    if (row === undefined || row.owners.some((owner) => owns(owner, path))) return;
    const owners = row.owners.map((owner) =>
      owner.endsWith("/") ? `files under ${owner}` : owner,
    );
    problems.push(
      `${path}:${line} imports ${specifier}, which only ${owners.join(" or ")} may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).`,
    );
  };
  traverseFast(ast.program, (node) => {
    const line = node.loc?.start.line ?? 1;
    if (node.type === "ImportDeclaration") {
      const values = node.specifiers.filter(
        (specifier) => specifier.type !== "ImportSpecifier" || specifier.importKind !== "type",
      );
      if (node.importKind !== "type" && (node.specifiers.length === 0 || values.length > 0))
        check(node.source.value, line);
    } else if (
      (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") &&
      node.source !== null &&
      node.source !== undefined &&
      node.exportKind !== "type"
    )
      check(node.source.value, line);
    else if (node.type === "ImportExpression" && node.source.type === "StringLiteral")
      check(node.source.value, line);
  });
  return problems;
};

const patternsIn = (target: ExportTarget): ReadonlyArray<string> =>
  target === null
    ? []
    : typeof target === "string"
      ? target.includes("*")
        ? [target]
        : []
      : Array.isArray(target)
        ? target.flatMap(patternsIn)
        : Object.entries(target).flatMap(([key, value]) => [
            ...(key.includes("*") ? [key] : []),
            ...patternsIn(value),
          ]);

const manifestProblems = (path: string, text: string): ReadonlyArray<string> => {
  const manifest = decodeManifest(text);
  return [
    ...(manifest.imports === undefined
      ? []
      : [
          `${path} has an "imports" field, whose #names reach files around the package's exports; import each file by a relative path or through an exports entry.`,
        ]),
    ...(manifest.exports === undefined ? [] : patternsIn(manifest.exports)).map(
      (pattern) =>
        `${path} exports the pattern ${pattern}, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.`,
    ),
  ];
};

export const checkLayout = (root: string, files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const problems: string[] = [];
  const parsed: Parsed[] = [];
  for (const path of files.toSorted()) {
    const text = readFileSync(join(root, path), "utf8");
    if (basename(path) === "package.json") problems.push(...manifestProblems(path, text));
    if (!sourceFile.test(path)) continue;
    const test = isTestCode(path);
    const ast = parse(text, {
      sourceType: "module",
      plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
      createImportExpressions: true,
    });
    const capped = lineCapProblem(path, codeLines(text, ast), test);
    if (capped !== undefined) problems.push(capped);
    if (test) continue;
    if (catchAllNames.has(basename(path)))
      problems.push(
        `${path}: a file named ${basename(path)} collects unrelated definitions; move each definition to the file of the concept it describes (AGENTS.md "Code layout").`,
      );
    problems.push(...schemaSqlProblems(path, text), ...ownedImportProblems({ path, ast }));
    parsed.push({ path, ast });
  }
  return [...problems, ...serviceProblems(parsed), ...exportListProblems(root)];
};

if (import.meta.main) {
  const root = dirname(import.meta.dirname);
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) {
    console.error(`check-layout: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const problems = checkLayout(root, files);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
