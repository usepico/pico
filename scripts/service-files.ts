import type { ParseResult } from "@babel/parser";
import { type File, type Node, type TraversalAncestors, traverse } from "@babel/types";
import { shadowed } from "./lexical-scope.ts";

export interface Parsed {
  readonly path: string;
  readonly ast: ParseResult<File>;
}

export type Resolve = (from: string, specifier: string) => string | undefined;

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

const nameOf = (node: Node): string =>
  node.type === "Identifier" ? node.name : node.type === "StringLiteral" ? node.value : "";

interface Binding {
  readonly module: string;
  readonly name: string;
}
type Export = Binding | { readonly local: string };

interface Module {
  readonly path: string;
  readonly ast: ParseResult<File>;
  readonly imports: ReadonlyMap<string, Binding>;
  readonly exports: ReadonlyMap<string, Export>;
  readonly exportAll: ReadonlyArray<string>;
}

const moduleOf = ({ path, ast }: Parsed): Module => {
  const imports = new Map<string, Binding>();
  const exports = new Map<string, Export>();
  const exportAll: string[] = [];
  for (const statement of ast.program.body) {
    if (statement.type === "ImportDeclaration" && statement.importKind !== "type")
      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportSpecifier" && specifier.importKind === "type") continue;
        imports.set(specifier.local.name, {
          module: statement.source.value,
          name:
            specifier.type === "ImportSpecifier"
              ? nameOf(specifier.imported)
              : specifier.type === "ImportNamespaceSpecifier"
                ? "*"
                : "default",
        });
      }
    else if (statement.type === "ExportAllDeclaration") exportAll.push(statement.source.value);
    else if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;
      const local =
        declaration.type === "Identifier"
          ? declaration.name
          : declaration.type === "ClassDeclaration"
            ? declaration.id?.name
            : undefined;
      if (local !== undefined) exports.set("default", { local });
    } else if (statement.type === "ExportNamedDeclaration") {
      const { declaration } = statement;
      if (declaration?.type === "ClassDeclaration" || declaration?.type === "FunctionDeclaration")
        if (declaration.id) exports.set(declaration.id.name, { local: declaration.id.name });
      if (declaration?.type === "VariableDeclaration")
        for (const { id } of declaration.declarations)
          if (id.type === "Identifier") exports.set(id.name, { local: id.name });
      const source = statement.source?.value;
      for (const specifier of statement.specifiers) {
        const exported = nameOf(specifier.exported);
        if (specifier.type === "ExportNamespaceSpecifier" && source !== undefined)
          exports.set(exported, { module: source, name: "*" });
        else if (specifier.type === "ExportSpecifier")
          exports.set(
            exported,
            source === undefined
              ? { local: nameOf(specifier.local) }
              : { module: source, name: nameOf(specifier.local) },
          );
      }
    }
  }
  return { path, ast, imports, exports, exportAll };
};

// The module and export a callee names, as in Layer.effect or an imported effect.
const calleeOf = (
  callee: Node,
  { imports }: Module,
  ancestors: TraversalAncestors,
): Binding | undefined => {
  const head = callee.type === "MemberExpression" ? callee.object : callee;
  if (head.type === "Identifier" && shadowed(head.name, ancestors)) return undefined;
  if (callee.type === "Identifier") {
    const named = imports.get(callee.name);
    return named?.name === "*" ? undefined : named;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.property.type === "Identifier"
  ) {
    const namespace = imports.get(callee.object.name);
    return namespace?.name === "*"
      ? { module: namespace.module, name: callee.property.name }
      : undefined;
  }
  return undefined;
};

interface Site {
  readonly name: string;
  readonly path: string;
  readonly line: number;
  readonly form: string;
}

const declarations = (module: Module): ReadonlyArray<Site> => {
  const found: Site[] = [];
  traverse(module.ast.program, (node, ancestors) => {
    if (node.type !== "CallExpression") return;
    const callee = calleeOf(node.callee, module, ancestors);
    if (callee?.module !== "effect/Context" || callee.name !== "Service") return;
    const [self] = node.typeArguments?.params ?? [];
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
      found.push({ name, path: module.path, line: node.loc?.start.line ?? 1, form: "Service" });
  });
  return found;
};

type ServiceAt = (module: Module, node: Node, ancestors: TraversalAncestors) => Site | undefined;
type Value = { readonly service: Site } | { readonly namespace: Module } | undefined;

const serviceResolver = (
  modules: ReadonlyMap<string, Module>,
  declared: ReadonlyArray<Site>,
  resolve: Resolve,
): ServiceAt => {
  const services = new Map(declared.map((site) => [`${site.path}#${site.name}`, site] as const));
  const target = (from: string, specifier: string): Module | undefined => {
    const path = resolve(from, specifier);
    return path === undefined ? undefined : modules.get(path);
  };
  const bound = (from: Module, { module, name }: Binding, seen: ReadonlySet<string>): Value => {
    const next = target(from.path, module);
    if (next === undefined) return undefined;
    return name === "*" ? { namespace: next } : exported(next, name, seen);
  };
  const local = (module: Module, name: string, seen: ReadonlySet<string>): Value => {
    const binding = module.imports.get(name);
    if (binding !== undefined) return bound(module, binding, seen);
    const service = services.get(`${module.path}#${name}`);
    return service === undefined ? undefined : { service };
  };
  const exported = (module: Module, name: string, seen: ReadonlySet<string>): Value => {
    const key = `${module.path}#${name}`;
    if (seen.has(key)) return undefined;
    const within = new Set([...seen, key]);
    const entry = module.exports.get(name);
    if (entry !== undefined)
      return "local" in entry ? local(module, entry.local, within) : bound(module, entry, within);
    for (const source of module.exportAll) {
      const next = target(module.path, source);
      const found = next === undefined ? undefined : exported(next, name, within);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const valueAt = (module: Module, node: Node, ancestors: TraversalAncestors): Value => {
    if (node.type === "Identifier")
      return shadowed(node.name, ancestors) ? undefined : local(module, node.name, new Set());
    if (node.type !== "MemberExpression" || node.computed || node.property.type !== "Identifier")
      return undefined;
    const object = valueAt(module, node.object, ancestors);
    return object !== undefined && "namespace" in object
      ? exported(object.namespace, node.property.name, new Set())
      : undefined;
  };
  return (module, node, ancestors) => {
    const value = valueAt(module, node, ancestors);
    return value !== undefined && "service" in value ? value.service : undefined;
  };
};

const sourceText = (node: Node): string =>
  node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression"
      ? `${sourceText(node.object)}.${sourceText(node.property)}`
      : "";

const implementations = (module: Module, serviceAt: ServiceAt): ReadonlyArray<Site> => {
  const found: Site[] = [];
  const add = (service: Site | undefined, line: number, form: string) => {
    if (service !== undefined) found.push({ name: service.name, path: module.path, line, form });
  };
  traverse(module.ast.program, (node, ancestors) => {
    if (node.type !== "CallExpression") return;
    const line = node.loc?.start.line ?? 1;
    const { callee } = node;
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      callee.property.name === "of"
    ) {
      add(serviceAt(module, callee.object, ancestors), line, `${sourceText(callee.object)}.of`);
      return;
    }
    const named = calleeOf(callee, module, ancestors);
    const [first] = node.arguments;
    if (named === undefined || first === undefined) return;
    if (implementers[named.module]?.has(named.name) === true)
      add(
        serviceAt(module, first, ancestors),
        line,
        `${named.module.split("/").at(-1)}.${named.name}`,
      );
  });
  return found;
};

export const serviceProblems = (
  files: ReadonlyArray<Parsed>,
  resolve: Resolve,
): ReadonlyArray<string> => {
  const modules = new Map(files.map((file) => [file.path, moduleOf(file)] as const));
  const declared = [...modules.values()].flatMap(declarations);
  const serviceAt = serviceResolver(modules, declared, resolve);
  const implemented = [...modules.values()].flatMap((module) => implementations(module, serviceAt));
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
          `${path}:${line} implements the service ${name} with ${form}; implement it in ${kebab(name)}.ts: the file that declares it, or a file named ${kebab(name)}.ts in the package that implements it, as packages/core/src/sessions.ts implements Sessions (AGENTS.md "Code layout").`,
      ),
  ];
};
