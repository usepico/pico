import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parse } from "@babel/parser";
import { type Node, traverseFast } from "@babel/types";
import * as Schema from "effect/Schema";

type LayerName = "plugin-api" | "core" | "host" | "protocol" | "sqlite" | "plugin" | "app";

interface Layer {
  readonly dir: string;
  readonly name?: string;
  readonly imports: ReadonlyArray<LayerName>;
}

const layers: Readonly<Record<LayerName, Layer>> = {
  "plugin-api": { dir: "packages/plugin-api", name: "@pico/plugin-api", imports: [] },
  core: { dir: "packages/core", name: "@pico/core", imports: ["plugin-api"] },
  host: { dir: "packages/host", name: "@pico/host", imports: ["core", "plugin-api"] },
  protocol: { dir: "packages/protocol", name: "@pico/protocol", imports: ["plugin-api"] },
  sqlite: { dir: "packages/sqlite", name: "@pico/sqlite", imports: ["plugin-api"] },
  plugin: { dir: "plugins/*", name: "@pico/plugin-*", imports: ["plugin-api", "sqlite", "plugin"] },
  app: { dir: "apps/*", imports: ["host", "protocol"] },
};

const layerNames = Object.keys(layers) as ReadonlyArray<LayerName>;

export type Violation = {
  readonly kind: "layer" | "testImport";
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  readonly message: string;
};

interface Package {
  readonly layer: LayerName;
  readonly root: string;
  readonly name: string | undefined;
}

const packageOfPath = (path: string): Package | undefined => {
  const parts = path.split("/");
  for (const layer of layerNames) {
    const { dir, name } = layers[layer];
    const pattern = dir.split("/");
    if (parts.length <= pattern.length) continue;
    const head = parts.slice(0, pattern.length);
    if (!pattern.every((part, i) => part === "*" || part === head[i])) continue;
    const wildcard = head[pattern.indexOf("*")];
    return {
      layer,
      root: head.join("/"),
      name: wildcard === undefined ? name : name?.replace("*", wildcard),
    };
  }
  return undefined;
};

const packageOfName = (name: string): Package | undefined => {
  const exact = layerNames.find((layer) => layers[layer].name === name);
  if (exact !== undefined) return { layer: exact, root: layers[exact].dir, name };
  for (const layer of layerNames) {
    const { dir, name: pattern } = layers[layer];
    const [prefix, suffix] = pattern?.split("*") ?? [];
    if (prefix === undefined || suffix === undefined) continue;
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
    const wildcard = name.slice(prefix.length, name.length - suffix.length);
    if (wildcard === "" || wildcard.includes("/")) continue;
    return { layer, root: dir.replace("*", wildcard), name };
  }
  return undefined;
};

const picoName = (specifier: string): string | undefined => /^@pico\/[^/]+/u.exec(specifier)?.[0];

const describeImports = (layer: LayerName): string => {
  const allowed = layers[layer].imports.map((each) =>
    each === "plugin" ? "other plugins' /api entries" : each,
  );
  return allowed.length === 0
    ? `layer ${layer} imports no other pico package`
    : `layer ${layer} imports only ${allowed.join(", ")}`;
};

const layerRule = `the layer table in scripts/check-deps.ts, from AGENTS.md "Boundaries"`;
const testImportRule = `a test imports only the public entries (package.json exports) of what it tests and @pico/plugin-api/testing, AGENTS.md "Tests"`;

type Reach = { readonly specifier: string; readonly line: number };

const literalSpecifier = (node: Node): string | undefined =>
  node.type === "StringLiteral"
    ? node.value
    : node.type === "TemplateLiteral" && node.expressions.length === 0
      ? (node.quasis[0]?.value.cooked ?? undefined)
      : undefined;

const reaches = (source: string, tsx: boolean): ReadonlyArray<Reach> => {
  const found: Reach[] = [];
  const reach = (node: Node, specifier: string | undefined) => {
    if (specifier !== undefined) found.push({ specifier, line: node.loc?.start.line ?? 1 });
  };
  const ast = parse(source, {
    sourceType: "module",
    createImportExpressions: true,
    plugins: tsx ? ["typescript", "jsx"] : ["typescript"],
  });
  traverseFast(ast.program, (node) => {
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
        reach(node, node.source.value);
        break;
      case "ExportNamedDeclaration":
        reach(node, node.source?.value);
        break;
      case "ImportExpression":
        reach(node, literalSpecifier(node.source));
        break;
      case "TSImportType":
        reach(node, node.argument.value);
        break;
      case "TSExternalModuleReference":
        reach(node, node.expression.value);
        break;
    }
  });
  return found;
};

const testFile = /\.test\.tsx?$/u;
const sourceFile = /\.tsx?$/u;

const Manifest = Schema.Struct({
  exports: Schema.optional(
    Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
  ),
});
const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

type Exports = ReadonlyMap<string, string>;

const inside = (path: string, dir: string): boolean => path.startsWith(dir + "/");

export const checkDeps = (givenRoot: string, files: ReadonlyArray<string>): Violation[] => {
  const root = realpathSync(givenRoot);
  const exportsCache = new Map<string, Exports>();
  const exportsOf = (pkg: string): Exports => {
    const cached = exportsCache.get(pkg);
    if (cached !== undefined) return cached;
    const path = join(root, pkg, "package.json");
    const declared = existsSync(path)
      ? decodeManifest(readFileSync(path, "utf8")).exports
      : undefined;
    const entries: ReadonlyArray<readonly [string, string]> =
      declared === undefined
        ? []
        : typeof declared === "string"
          ? [[".", declared]]
          : Object.entries(declared);
    const map = new Map(
      entries.map(([subpath, target]) => [subpath, relative(root, resolve(root, pkg, target))]),
    );
    exportsCache.set(pkg, map);
    return map;
  };

  const resolveRelative = (file: string, specifier: string): string => {
    const from = dirname(join(root, file));
    try {
      return relative(root, realpathSync(Bun.resolveSync(specifier, from)));
    } catch {
      return relative(root, resolve(from, specifier));
    }
  };

  const violations: Violation[] = [];
  const report = (kind: Violation["kind"], file: string, { specifier, line }: Reach, why: string) =>
    violations.push({
      kind,
      file,
      line,
      specifier,
      message: `${file}:${line} imports ${specifier}: ${why}`,
    });

  const checkLayer = (file: string, own: Package, reach: Reach) => {
    const { specifier } = reach;
    const name = picoName(specifier);
    if (name === undefined && !specifier.startsWith(".")) return;
    const target =
      name !== undefined ? packageOfName(name) : packageOfPath(resolveRelative(file, specifier));
    if (target === undefined) {
      const why =
        name === undefined
          ? `it leaves ${own.root} for a path no layer owns (${layerRule})`
          : `${name} belongs to no layer (${layerRule})`;
      report("layer", file, reach, why);
      return;
    }
    if (target.root === own.root) return;
    if (!layers[own.layer].imports.includes(target.layer)) {
      report(
        "layer",
        file,
        reach,
        `it is layer ${target.layer}, and ${describeImports(own.layer)} (${layerRule})`,
      );
      return;
    }
    if (target.layer === "plugin" && specifier !== `${target.name}/api`) {
      report(
        "layer",
        file,
        reach,
        `a plugin reaches another plugin only through its /api entry, ${target.name}/api (${layerRule})`,
      );
    }
  };

  const checkTestImport = (file: string, own: Package | undefined, reach: Reach) => {
    const { specifier } = reach;
    const name = picoName(specifier);
    if (name !== undefined) {
      const target = packageOfName(name);
      const subpath = `.${specifier.slice(name.length)}`;
      if (target !== undefined && exportsOf(target.root).has(subpath)) return;
      report(
        "testImport",
        file,
        reach,
        `it is not an exports entry of ${name} (${testImportRule})`,
      );
      return;
    }
    if (!specifier.startsWith(".")) return;
    const resolved = resolveRelative(file, specifier);
    if (inside(file, "scripts")) {
      if (inside(resolved, "scripts") && !testFile.test(resolved)) return;
      report(
        "testImport",
        file,
        reach,
        `a test under scripts/ imports only the scripts it tests (AGENTS.md "Tests")`,
      );
      return;
    }
    if (own !== undefined && [...exportsOf(own.root).values()].includes(resolved)) return;
    report(
      "testImport",
      file,
      reach,
      `${resolved} is not an exports target of ${own?.root ?? "a package"} (${testImportRule})`,
    );
  };

  for (const file of files.toSorted()) {
    if (!sourceFile.test(file)) continue;
    const own = packageOfPath(file);
    const isTest = testFile.test(file);
    if (own === undefined && !isTest) continue;
    for (const reach of reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))) {
      if (own !== undefined) checkLayer(file, own, reach);
      if (isTest) checkTestImport(file, own, reach);
    }
  }
  return violations;
};

if (import.meta.main) {
  const root = dirname(import.meta.dirname);
  const listed = spawnSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  if (listed.status !== 0) {
    console.error(`check-deps: git ls-files failed: ${listed.stderr}`);
    process.exit(2);
  }
  const files = listed.stdout
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)));
  const violations = checkDeps(root, files);
  for (const violation of violations) console.error(violation.message);
  if (violations.length > 0) process.exit(1);
}
