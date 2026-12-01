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
const layerRoots = new Set(layerNames.map((layer) => layers[layer].dir.split("/")[0]));

export type Violation =
  | {
      readonly kind: "layer" | "testImport";
      readonly file: string;
      readonly line: number;
      readonly specifier: string;
      readonly message: string;
    }
  | {
      readonly kind: "noLayer" | "noPackage" | "exportedTestFile";
      readonly file: string;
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
const testingEntry = "@pico/plugin-api/testing";
const testImportRule = `a test imports only the public entries (package.json exports) of what it tests, ${testingEntry}, and the test helpers under its own package's test/, which import the same; package code imports no file under a package's test/; AGENTS.md "Tests"`;

type Reach = { readonly specifier: string; readonly line: number };

const staticString = (node: Node): string | undefined =>
  node.type === "StringLiteral"
    ? node.value
    : node.type === "TemplateLiteral" && node.expressions.length === 0
      ? (node.quasis[0]?.value.cooked ?? undefined)
      : undefined;

// Bun also loads modules through require, module.require and import.meta.require in ES modules.
const isLoader = (callee: Node): boolean =>
  (callee.type === "Identifier" && callee.name === "require") ||
  (callee.type === "MemberExpression" &&
    (callee.computed
      ? staticString(callee.property)
      : callee.property.type === "Identifier"
        ? callee.property.name
        : undefined) === "require" &&
    ((callee.object.type === "Identifier" && callee.object.name === "module") ||
      (callee.object.type === "MetaProperty" && callee.object.meta.name === "import")));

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
        reach(node, staticString(node.source));
        break;
      case "TSImportType":
        reach(node, node.argument.value);
        break;
      case "TSExternalModuleReference":
        reach(node, node.expression.value);
        break;
      case "CallExpression":
        if (isLoader(node.callee) && node.arguments[0] !== undefined)
          reach(node, staticString(node.arguments[0]));
        break;
    }
  });
  return found;
};

const testFile = /\.test\.tsx?$/u;
const sourceFile = /\.tsx?$/u;

type ExportTarget =
  | string
  | null
  | ReadonlyArray<ExportTarget>
  | { readonly [condition: string]: ExportTarget };
const ExportTarget: Schema.Codec<ExportTarget> = Schema.Union([
  Schema.String,
  Schema.Null,
  Schema.Array(Schema.suspend(() => ExportTarget)),
  Schema.Record(
    Schema.String,
    Schema.suspend(() => ExportTarget),
  ),
]);
const Manifest = Schema.Struct({
  name: Schema.optional(Schema.String),
  exports: Schema.optional(ExportTarget),
});
const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

const isTargetList = (target: ExportTarget): target is ReadonlyArray<ExportTarget> =>
  Array.isArray(target);

const targetFiles = (target: ExportTarget): ReadonlyArray<string> =>
  target === null
    ? []
    : typeof target === "string"
      ? [target]
      : isTargetList(target)
        ? target.flatMap(targetFiles)
        : Object.values(target).flatMap(targetFiles);

// "exports" is one target for ".", or a map whose keys all start with "." from subpath to target.
const exportEntries = (exports: ExportTarget): ReadonlyArray<readonly [string, ExportTarget]> => {
  if (exports === null || typeof exports === "string" || isTargetList(exports))
    return [[".", exports]];
  const keys = Object.keys(exports);
  return keys.length > 0 && keys.every((key) => key.startsWith("."))
    ? Object.entries(exports)
    : [[".", exports]];
};

type Published = {
  readonly name: string | undefined;
  readonly subpaths: ReadonlySet<string>;
  readonly files: ReadonlySet<string>;
};

const inside = (path: string, dir: string): boolean => path.startsWith(dir + "/");

const underTest = (path: string, pkg: Package | undefined): boolean =>
  pkg !== undefined && inside(path, `${pkg.root}/test`);

const isHelper = (path: string, pkg: Package | undefined): boolean =>
  underTest(path, pkg) && sourceFile.test(path) && !testFile.test(path);

export const checkDeps = (givenRoot: string, files: ReadonlyArray<string>): Violation[] => {
  const root = realpathSync(givenRoot);
  const publishedCache = new Map<string, Published>();
  const publishedBy = (pkg: string): Published => {
    const cached = publishedCache.get(pkg);
    if (cached !== undefined) return cached;
    const path = join(root, pkg, "package.json");
    const manifest: typeof Manifest.Type = existsSync(path)
      ? decodeManifest(readFileSync(path, "utf8"))
      : {};
    const entries = (manifest.exports === undefined ? [] : exportEntries(manifest.exports)).map(
      ([subpath, target]) =>
        [
          subpath,
          targetFiles(target).map((file) => relative(root, resolve(root, pkg, file))),
        ] as const,
    );
    const published = {
      name: manifest.name,
      subpaths: new Set(
        entries.flatMap(([subpath, targets]) => (targets.length > 0 ? [subpath] : [])),
      ),
      files: new Set(entries.flatMap(([, targets]) => targets)),
    };
    publishedCache.set(pkg, published);
    return published;
  };

  const packageNamed = (name: string, own: Package | undefined): Package | undefined =>
    own !== undefined && publishedBy(own.root).name === name ? own : packageOfName(name);

  const resolveRelative = (file: string, specifier: string): string => {
    const from = dirname(join(root, file));
    try {
      return relative(root, realpathSync(Bun.resolveSync(specifier, from)));
    } catch {
      return relative(root, resolve(from, specifier));
    }
  };

  const violations: Violation[] = [];
  const report = (
    kind: "layer" | "testImport",
    file: string,
    { specifier, line }: Reach,
    why: string,
  ) =>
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
      name !== undefined
        ? packageNamed(name, own)
        : packageOfPath(resolveRelative(file, specifier));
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
      const target = packageNamed(name, own);
      const subpath = `.${specifier.slice(name.length)}`;
      if (target !== undefined && publishedBy(target.root).subpaths.has(subpath)) return;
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
    if (own !== undefined && publishedBy(own.root).files.has(resolved)) return;
    if (isHelper(resolved, own)) return;
    report(
      "testImport",
      file,
      reach,
      `${resolved} is not an exports target of ${own?.root ?? "a package"} (${testImportRule})`,
    );
  };

  for (const file of files.toSorted()) {
    const own = packageOfPath(file);
    if (own !== undefined && file === `${own.root}/package.json`)
      for (const target of publishedBy(own.root).files)
        if (underTest(target, own))
          violations.push({
            kind: "exportedTestFile",
            file: target,
            message: `${target} is under ${own.root}/test/, so ${file} leaves it out of exports (${testImportRule})`,
          });
    if (!sourceFile.test(file)) continue;
    const isTest = testFile.test(file);
    const helper = isHelper(file, own);
    const testCode = isTest || helper;
    const [top, ...rest] = file.split("/");
    if (own === undefined && top !== undefined && layerRoots.has(top)) {
      const dir = `${top}/${rest[0]}`;
      violations.push(
        rest.length === 1
          ? {
              kind: "noPackage",
              file,
              message: `${file} sits directly in ${top}/, which holds only package directories; move it into one (docs/design.md section 3)`,
            }
          : {
              kind: "noLayer",
              file,
              message: `${file}: no layer owns ${dir}; add ${dir} to the layer table in scripts/check-deps.ts (AGENTS.md "Boundaries")`,
            },
      );
    }
    if (own === undefined && !isTest) continue;
    for (const reach of reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))) {
      if (own !== undefined && !(testCode && reach.specifier === testingEntry))
        checkLayer(file, own, reach);
      if (testCode) checkTestImport(file, own, reach);
      else if (reach.specifier.startsWith(".")) {
        const resolved = resolveRelative(file, reach.specifier);
        if (underTest(resolved, packageOfPath(resolved)))
          report(
            "testImport",
            file,
            reach,
            `${resolved} is under a package's test/ (${testImportRule})`,
          );
      }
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
