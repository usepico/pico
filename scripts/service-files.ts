import type { ParseResult } from "@babel/parser";
import { type File, type Node, traverse } from "@babel/types";

export interface Parsed {
  readonly path: string;
  readonly ast: ParseResult<File>;
}

const implementers: Readonly<Record<string, ReadonlySet<string>>> = {
  "effect/Context": new Set(["make", "add"]),
  "effect/Layer": new Set(["effect", "succeed", "sync"]),
};

const kebab = (name: string): string =>
  name
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1-$2")
    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
    .toLowerCase();

const stem = (path: string): string => (path.split("/").at(-1) ?? "").replace(/\.tsx?$/u, "");

interface Imports {
  readonly namespaces: ReadonlyMap<string, string>;
  readonly named: ReadonlyMap<string, { readonly module: string; readonly name: string }>;
}

const importsOf = ({ ast }: Parsed): Imports => {
  const namespaces = new Map<string, string>();
  const named = new Map<string, { readonly module: string; readonly name: string }>();
  for (const statement of ast.program.body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type === "ImportNamespaceSpecifier")
        namespaces.set(specifier.local.name, statement.source.value);
      else if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type")
        named.set(specifier.local.name, {
          module: statement.source.value,
          name:
            specifier.imported.type === "Identifier"
              ? specifier.imported.name
              : specifier.imported.value,
        });
    }
  }
  return { namespaces, named };
};

// The module and export a callee names, as in Layer.effect or an imported effect.
const calleeOf = (callee: Node, { namespaces, named }: Imports) => {
  if (callee.type === "Identifier") return named.get(callee.name);
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.property.type === "Identifier"
  ) {
    const module = namespaces.get(callee.object.name);
    return module === undefined ? undefined : { module, name: callee.property.name };
  }
  return undefined;
};

interface Site {
  readonly name: string;
  readonly path: string;
  readonly line: number;
  readonly form: string;
}

const declarations = (file: Parsed, imports: Imports): ReadonlyArray<Site> => {
  const found: Site[] = [];
  traverse(file.ast.program, (node, ancestors) => {
    if (node.type !== "CallExpression") return;
    const callee = calleeOf(node.callee, imports);
    if (callee?.module !== "effect/Context" || callee.name !== "Service") return;
    const [self] = node.typeParameters?.params ?? [];
    const holder = ancestors.at(-1)?.node;
    const name =
      node.arguments.length === 0
        ? self?.type === "TSTypeReference" && self.typeName.type === "Identifier"
          ? self.typeName.name
          : undefined
        : holder?.type === "VariableDeclarator" && holder.id.type === "Identifier"
          ? holder.id.name
          : undefined;
    if (name !== undefined)
      found.push({ name, path: file.path, line: node.loc?.start.line ?? 1, form: "Service" });
  });
  return found;
};

const implementations = (
  file: Parsed,
  imports: Imports,
  services: ReadonlySet<string>,
): ReadonlyArray<Site> => {
  const found: Site[] = [];
  traverse(file.ast.program, (node) => {
    if (node.type !== "CallExpression") return;
    const line = node.loc?.start.line ?? 1;
    const { callee } = node;
    if (
      callee.type === "MemberExpression" &&
      callee.object.type === "Identifier" &&
      services.has(callee.object.name) &&
      callee.property.type === "Identifier" &&
      callee.property.name === "of"
    ) {
      found.push({
        name: callee.object.name,
        path: file.path,
        line,
        form: `${callee.object.name}.of`,
      });
      return;
    }
    const named = calleeOf(callee, imports);
    const [first] = node.arguments;
    if (
      named !== undefined &&
      implementers[named.module]?.has(named.name) === true &&
      first?.type === "Identifier" &&
      services.has(first.name)
    )
      found.push({
        name: first.name,
        path: file.path,
        line,
        form: `${named.module.split("/").at(-1)}.${named.name}`,
      });
  });
  return found;
};

export const serviceProblems = (files: ReadonlyArray<Parsed>): ReadonlyArray<string> => {
  const scanned = files.map((file) => ({ file, imports: importsOf(file) }));
  const declared = scanned.flatMap(({ file, imports }) => declarations(file, imports));
  const services = new Set(declared.map(({ name }) => name));
  const implemented = scanned.flatMap(({ file, imports }) =>
    implementations(file, imports, services),
  );
  return [
    ...declared
      .filter(({ name, path }) => stem(path) !== kebab(name))
      .map(
        ({ name, path, line }) =>
          `${path}:${line} declares the service ${name}; move it to ${kebab(name)}.ts, the file named for it. Each file holds one concept and is named for it (AGENTS.md "Code layout").`,
      ),
    ...implemented
      .filter(({ name, path }) => stem(path) !== kebab(name))
      .map(
        ({ name, path, line, form }) =>
          `${path}:${line} implements the service ${name} with ${form}; implement it only in a file named ${kebab(name)}.ts, as packages/core/src/sessions.ts implements Sessions (AGENTS.md "Code layout").`,
      ),
  ];
};
