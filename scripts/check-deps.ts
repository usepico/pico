import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { apiReaches } from "./api-reaches.ts";
import { type Reach, reaches } from "./module-reaches.ts";
import { importTargets, picoName, publishedIn } from "./package-exports.ts";
import { packageName, packageNames, scope } from "./package-names.ts";
import {
  exportedTestFiles,
  isHelper,
  packageCodeProblem,
  type Packages,
  sourceFile,
  testFile,
  testImportProblem,
} from "./test-import-rules.ts";

type LayerName =
  | "kernel-api"
  | "ui-api"
  | "kernel"
  | "sqlite"
  | "plugin"
  | "host"
  | "daemon"
  | "runtime";

interface Layer {
  readonly dir: string;
  readonly imports: ReadonlyArray<LayerName>;
  readonly testImports?: ReadonlyArray<LayerName>;
  readonly pluginEntries?: boolean;
}

const layers: Readonly<Record<LayerName, Layer>> = {
  "kernel-api": { dir: "packages/kernel-api", imports: [] },
  "ui-api": { dir: "packages/ui-api", imports: [] },
  kernel: { dir: "packages/kernel", imports: ["kernel-api"] },
  sqlite: { dir: "packages/sqlite", imports: [] },
  plugin: {
    dir: "plugins/*",
    imports: ["kernel-api", "ui-api", "sqlite", "plugin"],
    testImports: ["kernel"],
  },
  host: {
    dir: "packages/host",
    imports: ["kernel-api", "kernel"],
    testImports: ["plugin"],
  },
  daemon: { dir: "packages/daemon", imports: ["host", "kernel-api"] },
  runtime: {
    dir: "packages/runtime",
    imports: ["daemon"],
    testImports: ["host", "plugin", "ui-api"],
    pluginEntries: true,
  },
};

const layerNames = Object.keys(layers) as ReadonlyArray<LayerName>;
const layerRoots = new Set(layerNames.map((layer) => layers[layer].dir.split("/")[0]));

// pico-runtime and its daemon load every plugin from the home's disk, so their modules reach no
// plugin, not even through another module; their tests may use a plugin's client.
const pluginFreeDirs = ["packages/runtime/", "packages/daemon/"];
const pluginFreeRule = (dir: string) =>
  `code under ${dir} reaches no plugin (the plugin-free rule in scripts/check-deps.ts)`;

export type Violation =
  | {
      readonly kind: "layer" | "testImport" | "pluginReach" | "apiReach";
      readonly file: string;
      readonly line: number;
      readonly specifier: string;
      readonly message: string;
    }
  | {
      readonly kind: "noLayer" | "noPackage" | "exportedTestFile" | "packageName" | "oldScope";
      readonly file: string;
      readonly message: string;
    };

interface Package {
  readonly layer: LayerName;
  readonly root: string;
  readonly name: string;
}

const packageOfPath = (path: string): Package | undefined => {
  const parts = path.split("/");
  for (const layer of layerNames) {
    const pattern = layers[layer].dir.split("/");
    if (parts.length <= pattern.length) continue;
    const head = parts.slice(0, pattern.length);
    if (!pattern.every((part, i) => part === "*" || part === head[i])) continue;
    const root = head.join("/");
    return { layer, root, name: packageName(root) };
  }
  return undefined;
};

const packageOfName = (root: string, name: string): Package | undefined => {
  const base = name.slice(scope.length);
  const fixed = layerNames.find((layer) => layers[layer].dir === `packages/${base}`);
  if (fixed !== undefined) return { layer: fixed, root: layers[fixed].dir, name };
  const dir = layers.plugin.dir.replace("*", base);
  return existsSync(join(root, dir, "package.json"))
    ? { layer: "plugin", root: dir, name }
    : undefined;
};

const describeImports = (layer: LayerName): string => {
  const allowed = layers[layer].imports.map((each) =>
    each !== "plugin"
      ? each
      : layers[layer].pluginEntries === true
        ? "plugins' exported entries"
        : "other plugins' /api entries",
  );
  return allowed.length === 0
    ? `layer ${layer} imports no other pico package`
    : `layer ${layer} imports only ${allowed.join(", ")}`;
};

const layerRule = `the layer table in scripts/check-deps.ts`;

export const workspacePackages = (root: string): Packages<Package> => {
  const publishedBy = publishedIn(root);

  const packageNamed = (name: string): Package | undefined => packageOfName(root, name);

  const resolveRelative = (file: string, specifier: string): string => {
    const from = dirname(join(root, file));
    try {
      return relative(root, realpathSync(Bun.resolveSync(specifier, from)));
    } catch {
      return relative(root, resolve(from, specifier));
    }
  };

  const manifestDir = (path: string): string | undefined => {
    for (let dir = dirname(path); dir !== "."; dir = dirname(dir))
      if (existsSync(join(root, dir, "package.json"))) return dir;
    return undefined;
  };

  return { publishedBy, packageNamed, packageOfPath, resolveRelative, manifestDir };
};

const pluginReaches = (root: string, files: ReadonlyArray<string>): Violation[] => {
  const resolveImports = importTargets(
    root,
    files.filter((file) => file.endsWith("/package.json")).map(dirname),
  );
  const reachesOf = (file: string) =>
    existsSync(join(root, file))
      ? reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))
      : [];
  const violations: Violation[] = [];
  for (const file of files.toSorted()) {
    const dir = pluginFreeDirs.find((free) => file.startsWith(free));
    if (dir === undefined || !sourceFile.test(file) || testFile.test(file)) continue;
    if (isHelper(file, packageOfPath(file))) continue;
    for (const reach of reachesOf(file)) {
      const chain = [file];
      const seen = new Set(chain);
      const queue: Array<{
        readonly from: string;
        readonly specifier: string;
        readonly via: ReadonlyArray<string>;
      }> = [{ from: file, specifier: reach.specifier, via: chain }];
      for (const { from, specifier, via } of queue) {
        const targets = resolveImports(from, specifier);
        const named = picoName(specifier);
        const plugin =
          named !== undefined && packageOfName(root, named)?.layer === "plugin"
            ? specifier
            : targets.find((target) => target.startsWith("plugins/"));
        if (plugin !== undefined) {
          const path = [...via, plugin].join(" -> ");
          violations.push({
            kind: "pluginReach",
            file,
            line: reach.line,
            specifier: reach.specifier,
            message: `${file}:${reach.line} imports ${reach.specifier}, which reaches ${plugin} (${path}): ${pluginFreeRule(dir)}`,
          });
          break;
        }
        for (const target of targets) {
          if (seen.has(target) || !sourceFile.test(target)) continue;
          seen.add(target);
          for (const next of reachesOf(target))
            queue.push({ from: target, specifier: next.specifier, via: [...via, target] });
        }
      }
    }
  }
  return violations;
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
      name !== undefined ? packageNamed(name) : packageOfPath(resolveRelative(file, specifier));
    if (target === undefined)
      return name === undefined
        ? `it leaves ${own.root} for a path no layer owns (${layerRule})`
        : `${name} belongs to no layer (${layerRule})`;
    if (target.root === own.root) return undefined;
    const { imports, testImports = [], pluginEntries = false } = layers[own.layer];
    if (!imports.includes(target.layer) && !(testCode && testImports.includes(target.layer)))
      return `it is layer ${target.layer}, and ${describeImports(own.layer)} (${layerRule})`;
    if (target.layer !== "plugin") return undefined;
    if (
      !pluginEntries &&
      (specifier === `${target.name}/api` || (testCode && specifier === target.name))
    )
      return undefined;
    if (!pluginEntries)
      return `a plugin reaches another plugin only through its /api entry, ${target.name}/api (${layerRule})`;
    const subpath = name === undefined ? undefined : `.${specifier.slice(name.length)}`;
    if (subpath === undefined || !packages.publishedBy(target.root).subpaths.has(subpath))
      return `it is not an entry that ${target.root}/package.json exports, and ${describeImports(own.layer)} (${layerRule})`;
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
              message: `${file} sits directly in ${top}/, which holds only package directories; move it into one`,
            }
          : {
              kind: "noLayer",
              file,
              message: `${file}: no layer owns ${dir}; add ${dir} to the layer table in scripts/check-deps.ts`,
            },
      );
    }
    for (const reach of reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))) {
      const layerWhy =
        own !== undefined ? layerProblem(file, own, reach.specifier, testCode) : undefined;
      if (layerWhy !== undefined) report("layer", file, reach, layerWhy);
      const why = testCode
        ? testImportProblem(packages, file, own, reach.specifier)
        : packageCodeProblem(packages, file, reach.specifier);
      if (why !== undefined) report("testImport", file, reach, why);
    }
  }
  return [
    ...violations,
    ...pluginReaches(root, files),
    ...apiReaches(root, files),
    ...packageNames(root, files),
  ];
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
