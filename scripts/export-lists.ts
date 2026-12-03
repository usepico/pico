import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import * as Schema from "effect/Schema";
import { decodeManifest, exportEntries, targetFiles } from "./package-exports.ts";

const command = "bun run exports";
const header = `# ${command} writes this list of the names each package.json "exports" entry exports.`;

class Unlisted extends Error {}

interface Export {
  readonly kinds: ReadonlyArray<string>;
  readonly typeOnly: boolean;
  readonly origin: string;
}

const typeKinds = new Set(["interface", "type"]);

const describe = ({ kinds, typeOnly }: Export): string =>
  `${typeOnly && kinds.some((kind) => !typeKinds.has(kind)) ? "type-only " : ""}${kinds.toSorted().join("+")}`;

const declared = (node: Node): ReadonlyArray<readonly [string, string]> => {
  switch (node.type) {
    case "VariableDeclaration":
      return node.declarations.map(({ id }) => {
        if (id.type !== "Identifier") throw new Unlisted("it exports a destructuring pattern");
        return [id.name, node.kind] as const;
      });
    case "FunctionDeclaration":
    case "TSDeclareFunction":
      return node.id === null || node.id === undefined ? [] : [[node.id.name, "function"]];
    case "ClassDeclaration":
      return node.id === null || node.id === undefined ? [] : [[node.id.name, "class"]];
    case "TSInterfaceDeclaration":
      return [[node.id.name, "interface"]];
    case "TSTypeAliasDeclaration":
      return [[node.id.name, "type"]];
    case "TSEnumDeclaration":
      return [[node.id.name, "enum"]];
    case "TSModuleDeclaration":
      return node.id.type === "StringLiteral" ? [] : [[outermost(node.id), "namespace"]];
    default:
      return [];
  }
};

const outermost = (name: Node): string =>
  name.type === "TSQualifiedName" ? outermost(name.left) : nameOf(name);

const nameOf = (node: Node): string =>
  node.type === "Identifier" ? node.name : node.type === "StringLiteral" ? node.value : "";

const moduleExports = (
  root: string,
  file: string,
  seen: ReadonlySet<string>,
): ReadonlyMap<string, Export> => {
  if (seen.has(file)) throw new Unlisted(`${file} re-exports itself through a cycle`);
  const within = new Set([...seen, file]);
  const { body } = parse(readFileSync(join(root, file), "utf8"), {
    sourceType: "module",
    plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  }).program;
  const locals = new Map<string, ReadonlyArray<string>>();
  const imports = new Map<string, { readonly source: string; readonly name: string }>();
  for (const statement of body) {
    const node =
      statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;
    for (const [name, kind] of node === null || node === undefined ? [] : declared(node))
      locals.set(name, [...(locals.get(name) ?? []), kind]);
    if (statement.type === "ImportDeclaration")
      for (const specifier of statement.specifiers)
        imports.set(specifier.local.name, {
          source: statement.source.value,
          name:
            specifier.type === "ImportSpecifier"
              ? nameOf(specifier.imported)
              : specifier.type === "ImportDefaultSpecifier"
                ? "default"
                : "*",
        });
  }
  const resolve = (source: string): string => {
    try {
      return relative(root, Bun.resolveSync(source, join(root, dirname(file))));
    } catch {
      throw new Unlisted(`${file} re-exports ${source}, which does not resolve`);
    }
  };
  const reexport = (source: string, name: string, typeOnly: boolean): Export => {
    if (!source.startsWith("."))
      return { kinds: [`from ${source}`], typeOnly, origin: `${source}#${name}` };
    const target = resolve(source);
    if (name === "*") return { kinds: ["namespace"], typeOnly, origin: `${target}#*` };
    const found = moduleExports(root, target, within).get(name);
    if (found === undefined)
      throw new Unlisted(`${file} re-exports ${name}, which ${target} does not export`);
    return { ...found, typeOnly: typeOnly || found.typeOnly };
  };
  const exported = new Map<string, Export>();
  const starred = new Map<string, Export>();
  const ambiguous = new Set<string>();
  for (const statement of body) {
    if (statement.type === "ExportNamedDeclaration") {
      if (statement.declaration?.type === "TSImportEqualsDeclaration")
        throw new Unlisted(`${file} has a TSImportEqualsDeclaration, which this list cannot read`);
      const typeOnly = statement.exportKind === "type";
      for (const [name] of statement.declaration ? declared(statement.declaration) : [])
        exported.set(name, {
          kinds: locals.get(name) ?? [],
          typeOnly: false,
          origin: `${file}#${name}`,
        });
      for (const specifier of statement.specifiers) {
        const name = nameOf(specifier.exported);
        const source = statement.source?.value;
        if (specifier.type === "ExportNamespaceSpecifier")
          exported.set(name, reexport(source ?? "", "*", typeOnly));
        else if (specifier.type === "ExportDefaultSpecifier")
          throw new Unlisted(
            `${file} re-exports a default as ${name}, which this list cannot read`,
          );
        else {
          const only = typeOnly || specifier.exportKind === "type";
          const local = nameOf(specifier.local);
          const imported = imports.get(local);
          const kinds = locals.get(local);
          if (source !== undefined) exported.set(name, reexport(source, local, only));
          else if (kinds !== undefined)
            exported.set(name, { kinds, typeOnly: only, origin: `${file}#${local}` });
          else if (imported !== undefined)
            exported.set(name, reexport(imported.source, imported.name, only));
          else throw new Unlisted(`${file} exports ${local}, which it never declares`);
        }
      }
    } else if (statement.type === "ExportAllDeclaration") {
      const source = statement.source.value;
      if (!source.startsWith("."))
        throw new Unlisted(
          `${file} has export * from ${source}, whose names this list cannot know; re-export each name by name`,
        );
      const typeOnly = statement.exportKind === "type";
      for (const [name, entry] of moduleExports(root, resolve(source), within)) {
        if (name === "default") continue;
        const before = starred.get(name);
        if (before !== undefined && before.origin !== entry.origin) ambiguous.add(name);
        starred.set(name, {
          ...entry,
          typeOnly: (typeOnly || entry.typeOnly) && (before?.typeOnly ?? true),
        });
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;
      const named = declared(declaration);
      const local = declaration.type === "Identifier" ? declaration.name : named[0]?.[0];
      exported.set("default", {
        kinds: named.length > 0 ? named.map(([, kind]) => kind) : ["value"],
        typeOnly: false,
        origin: `${file}#${local ?? "default"}`,
      });
    } else if (
      statement.type === "TSExportAssignment" ||
      statement.type === "TSNamespaceExportDeclaration"
    )
      throw new Unlisted(`${file} has a ${statement.type}, which this list cannot read`);
  }
  for (const [name, entry] of starred)
    if (!exported.has(name) && !ambiguous.has(name)) exported.set(name, entry);
  return exported;
};

const exportList = (root: string, pkg: string): string | undefined => {
  const path = join(root, pkg, "package.json");
  const { exports } = decodeManifest(readFileSync(path, "utf8"));
  if (exports === undefined) return undefined;
  const lines = exportEntries(exports).flatMap(([subpath, target]) => {
    const files = [
      ...new Set(targetFiles(target).map((each) => relative(root, join(root, pkg, each)))),
    ];
    const [file] = files;
    if (files.length !== 1 || file === undefined)
      throw new Unlisted(
        `${pkg} exports ${subpath} as ${files.length} files, and a list reads one`,
      );
    if (file.includes("*"))
      throw new Unlisted(
        `${pkg} exports ${subpath} as the pattern ${file}, whose files a list cannot name`,
      );
    if (!existsSync(join(root, file)))
      throw new Unlisted(`${pkg} exports ${subpath} as ${file}, which does not exist`);
    return [...moduleExports(root, file, new Set())]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, entry]) => `${subpath} ${name} ${describe(entry)}`);
  });
  return `${header}\n${lines.join("\n")}\n`;
};

const Workspaces = Schema.Struct({
  workspaces: Schema.optional(
    Schema.Union([
      Schema.Array(Schema.String),
      Schema.Struct({ packages: Schema.Array(Schema.String) }),
    ]),
  ),
});
const decodeWorkspaces = Schema.decodeUnknownSync(Schema.fromJsonString(Workspaces));

const workspacePackages = (root: string): ReadonlyArray<string> => {
  const { workspaces = [] } = decodeWorkspaces(readFileSync(join(root, "package.json"), "utf8"));
  const globs = "packages" in workspaces ? workspaces.packages : workspaces;
  return globs
    .flatMap((glob) => [...new Bun.Glob(`${glob}/package.json`).scanSync({ cwd: root })])
    .map((path) => dirname(path))
    .toSorted();
};

const listPath = (pkg: string): string => `${pkg}/exports.txt`;

export const exportListProblems = (root: string): ReadonlyArray<string> =>
  workspacePackages(root).flatMap((pkg) => {
    const path = listPath(pkg);
    const committed = existsSync(join(root, path))
      ? readFileSync(join(root, path), "utf8")
      : undefined;
    try {
      const list = exportList(root, pkg);
      if (list === committed) return [];
      return [
        list === undefined
          ? `${path} lists exports, but ${pkg}/package.json has no "exports"; run ${command} to remove it.`
          : `${path} is ${committed === undefined ? "missing" : "stale"}; run ${command} and commit the list with the change to the exports of ${pkg}.`,
      ];
    } catch (error) {
      if (!(error instanceof Unlisted)) throw error;
      return [`${pkg}: ${command} cannot list its exports: ${error.message}.`];
    }
  });

if (import.meta.main) {
  const root = dirname(import.meta.dirname);
  for (const pkg of workspacePackages(root)) {
    const path = join(root, listPath(pkg));
    const before = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    let list: string | undefined;
    try {
      list = exportList(root, pkg);
    } catch (error) {
      if (!(error instanceof Unlisted)) throw error;
      console.error(`${pkg}: cannot list its exports: ${error.message}`);
      process.exit(1);
    }
    if (list === before) continue;
    if (list === undefined) rmSync(path);
    else writeFileSync(path, list);
    console.log(`${list === undefined ? "removed" : "wrote"} ${listPath(pkg)}`);
  }
}
