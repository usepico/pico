import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "@babel/parser";
import { type File, type Node, type TSPropertySignature, traverseFast } from "@babel/types";
import { codeLines, lineCapProblem, withoutComments } from "./line-caps.ts";
import { reachesIn } from "./module-reaches.ts";
import { decodeManifest, type ExportTarget, importResolver } from "./package-exports.ts";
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

const sqlName = String.raw`(?:[\w$]+|"[^"\n]+"|\[[^\]\n]+\]|\\?\x60[^\x60\n]+\x60|\\?'[^'\n]+'|\$\{[^}\n]+\})`;
const afterSqlName = String.raw`(?:[(;'"\x60]|(?:ON|AS|USING|ADD|RENAME|DROP|ALTER|BEFORE|AFTER|INSTEAD|INSERT|UPDATE|DELETE|CASCADE|RESTRICT)\b)`;
const schemaSql = new RegExp(
  String.raw`\b(?:CREATE\s+(?:(?:TEMP|TEMPORARY|UNIQUE|VIRTUAL)\s+)?|ALTER\s+|DROP\s+)(?:TABLE|INDEX|TRIGGER|VIEW)` +
    String.raw`(?=\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?${sqlName}(?:\.${sqlName})?\s*${afterSqlName})`,
  "giu",
);

const sourceFile = /\.tsx?$/u;
const isTestCode = (path: string): boolean =>
  /\.test\.tsx?$|\.type-test\.ts$/u.test(path) || /(?:^|\/)test\//u.test(path);

const segments = (path: string): ReadonlyArray<string> => path.split("/");
const basename = (path: string): string => segments(path).at(-1) ?? path;
const owns = (owner: string, path: string): boolean =>
  owner.endsWith("/")
    ? segments(path).slice(0, -1).includes(owner.slice(0, -1))
    : basename(path) === owner;

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

const schemaSqlProblems = (path: string, code: string): ReadonlyArray<string> =>
  segments(path).includes("migrations")
    ? []
    : [...code.matchAll(schemaSql)].map(
        (match) =>
          `${path}:${lineAt(code, match.index)} has schema SQL (${match[0].replace(/\s+/gu, " ")}); write it in a migration under a migrations/ directory.`,
      );

const ownedImportProblems = ({ path, ast }: Parsed): ReadonlyArray<string> =>
  reachesIn(ast).flatMap(({ specifier, line, typeOnly }) => {
    const row = ownedImports.find(
      ({ module }) => specifier === module || specifier.startsWith(`${module}/`),
    );
    if (typeOnly || row === undefined || row.owners.some((owner) => owns(owner, path))) return [];
    const owners = row.owners.map((owner) =>
      owner.endsWith("/") ? `files under ${owner}` : owner,
    );
    return [
      `${path}:${line} imports ${specifier}, which only ${owners.join(" or ")} may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).`,
    ];
  });

const fieldKey = (key: Node): string | undefined =>
  key.type === "Identifier" ? key.name : key.type === "StringLiteral" ? key.value : undefined;

type Declaration = {
  readonly name: string;
  readonly fields: ReadonlyArray<TSPropertySignature>;
  readonly names: ReadonlySet<string>;
  readonly bases: ReadonlySet<string>;
};

const isNever = (field: TSPropertySignature): boolean =>
  field.typeAnnotation?.typeAnnotation.type === "TSNeverKeyword";

const neverFieldProblems = (path: string, text: string, ast: File): ReadonlyArray<string> => {
  const fields: TSPropertySignature[] = [];
  const declarations: Declaration[] = [];
  traverseFast(ast.program, (node) => {
    if (node.type === "TSPropertySignature") fields.push(node);
    if (node.type !== "TSInterfaceDeclaration" && node.type !== "TSTypeAliasDeclaration") return;
    const own: TSPropertySignature[] = [];
    const names = new Set([node.id.name]);
    traverseFast(node, (inner) => {
      if (inner.type === "TSPropertySignature") own.push(inner);
      if (inner.type === "TSTypeReference" && inner.typeName.type === "Identifier")
        names.add(inner.typeName.name);
    });
    const bases = new Set<string>();
    for (const heritage of node.type === "TSInterfaceDeclaration" ? (node.extends ?? []) : [])
      traverseFast(heritage, (inner) => {
        if (inner.type === "Identifier") bases.add(inner.name);
      });
    declarations.push({ name: node.id.name, fields: own, names, bases });
  });
  const typesOtherwise = (
    name: string,
    key: string | undefined,
    seen: ReadonlySet<string> = new Set(),
  ): boolean =>
    !seen.has(name) &&
    declarations.some(
      (declaration) =>
        declaration.name === name &&
        (declaration.fields.some((field) => !isNever(field) && fieldKey(field.key) === key) ||
          [...declaration.bases].some((base) =>
            typesOtherwise(base, key, new Set([...seen, name])),
          )),
    );
  const exclusive = (field: TSPropertySignature): boolean =>
    declarations.some(
      (owner) =>
        owner.fields.includes(field) &&
        declarations.some(
          (type) =>
            type.names.has(owner.name) &&
            [...type.names].some((name) => typesOtherwise(name, fieldKey(field.key))),
        ),
    );
  return fields
    .filter((field) => isNever(field) && !exclusive(field))
    .map(
      (field) =>
        `${path}:${field.loc?.start.line ?? 1} has a field typed never (${text.slice(field.start ?? 0, field.end ?? 0)}); delete the field: a type does not need to reject a field no caller passes.`,
    );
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
    const code = withoutComments(text, ast);
    const capped = lineCapProblem(path, codeLines(code), test);
    if (capped !== undefined) problems.push(capped);
    if (test) continue;
    if (catchAllNames.has(basename(path)))
      problems.push(
        `${path}: a file named ${basename(path)} collects unrelated definitions; move each definition to the file of the concept it describes.`,
      );
    problems.push(
      ...schemaSqlProblems(path, code),
      ...ownedImportProblems({ path, ast }),
      ...neverFieldProblems(path, text, ast),
    );
    parsed.push({ path, ast });
  }
  const packages = files.filter((path) => basename(path) === "package.json").map(dirname);
  return [...problems, ...serviceProblems(parsed, importResolver(root, packages))];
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
