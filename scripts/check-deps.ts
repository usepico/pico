import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { type Reach, reaches } from "./module-reaches.ts";
import { picoName, publishedIn } from "./package-exports.ts";
import {
  exportedTestFiles,
  isHelper,
  packageCodeProblem,
  type Packages,
  sourceFile,
  testFile,
  testImportProblem,
  testingEntry,
} from "./test-import-rules.ts";

type LayerName =
  | "kernel-api"
  | "kernel"
  | "plugin-api"
  | "core"
  | "host"
  | "protocol"
  | "sqlite"
  | "plugin"
  | "daemon"
  | "app";

interface Layer {
  readonly dir: string;
  readonly name?: string;
  readonly imports: ReadonlyArray<LayerName>;
  readonly testImports?: ReadonlyArray<LayerName>;
}

const layers: Readonly<Record<LayerName, Layer>> = {
  "kernel-api": { dir: "packages/kernel-api", name: "@pico/kernel-api", imports: [] },
  kernel: { dir: "packages/kernel", name: "@pico/kernel", imports: ["kernel-api"] },
  "plugin-api": { dir: "packages/plugin-api", name: "@pico/plugin-api", imports: [] },
  core: { dir: "packages/core", name: "@pico/core", imports: ["plugin-api"] },
  host: { dir: "packages/host", name: "@pico/host", imports: ["core", "plugin-api"] },
  protocol: { dir: "packages/protocol", name: "@pico/protocol", imports: ["plugin-api"] },
  sqlite: { dir: "packages/sqlite", name: "@pico/sqlite", imports: [] },
  plugin: {
    dir: "plugins/*",
    name: "@pico/plugin-*",
    imports: ["kernel-api", "plugin-api", "sqlite", "plugin"],
    testImports: ["kernel"],
  },
  daemon: { dir: "apps/daemon", imports: ["host", "protocol", "plugin-api", "plugin"] },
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

const describeImports = (layer: LayerName): string => {
  const allowed = layers[layer].imports.map((each) =>
    each !== "plugin"
      ? each
      : layer === "daemon"
        ? "builtin plugins' main entries"
        : "other plugins' /api entries",
  );
  return allowed.length === 0
    ? `layer ${layer} imports no other pico package`
    : `layer ${layer} imports only ${allowed.join(", ")}`;
};

const layerRule = `the layer table in scripts/check-deps.ts, from AGENTS.md "Boundaries"`;

export const workspacePackages = (root: string): Packages<Package> => {
  const publishedBy = publishedIn(root);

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

  return { publishedBy, packageNamed, packageOfPath, resolveRelative };
};

export const checkDeps = (givenRoot: string, files: ReadonlyArray<string>): Violation[] => {
  const root = realpathSync(givenRoot);
  const packages = workspacePackages(root);
  const { packageNamed, resolveRelative } = packages;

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

  const layerProblem = (
    file: string,
    own: Package,
    specifier: string,
    testCode: boolean,
  ): string | undefined => {
    const name = picoName(specifier);
    if (name === undefined && !specifier.startsWith(".")) return undefined;
    const target =
      name !== undefined
        ? packageNamed(name, own)
        : packageOfPath(resolveRelative(file, specifier));
    if (target === undefined)
      return name === undefined
        ? `it leaves ${own.root} for a path no layer owns (${layerRule})`
        : `${name} belongs to no layer (${layerRule})`;
    if (target.root === own.root) return undefined;
    const { imports, testImports = [] } = layers[own.layer];
    if (!imports.includes(target.layer) && !(testCode && testImports.includes(target.layer)))
      return `it is layer ${target.layer}, and ${describeImports(own.layer)} (${layerRule})`;
    if (target.layer !== "plugin") return undefined;
    if (own.layer === "daemon")
      return specifier === target.name
        ? undefined
        : `the daemon reaches a builtin plugin only through its main entry, ${target.name} (${layerRule})`;
    if (specifier !== `${target.name}/api`)
      return `a plugin reaches another plugin only through its /api entry, ${target.name}/api (${layerRule})`;
    return undefined;
  };

  for (const file of files.toSorted()) {
    const own = packageOfPath(file);
    if (own !== undefined && file === `${own.root}/package.json`)
      for (const exported of exportedTestFiles(packages, own, file))
        violations.push({ kind: "exportedTestFile", ...exported });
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
    for (const reach of reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))) {
      const layerWhy =
        own !== undefined && !(testCode && reach.specifier === testingEntry)
          ? layerProblem(file, own, reach.specifier, testCode)
          : undefined;
      if (layerWhy !== undefined) report("layer", file, reach, layerWhy);
      const why = testCode
        ? testImportProblem(packages, file, own, reach.specifier)
        : reach.specifier === testingEntry && layerWhy !== undefined
          ? undefined
          : packageCodeProblem(packages, file, reach.specifier);
      if (why !== undefined) report("testImport", file, reach, why);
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
