import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { apiReaches } from "./imports/api-reaches.ts";
import { pluginReaches } from "./imports/plugin-reaches.ts";
import { type Reach, reaches } from "./imports/module-reaches.ts";
import { uiReaches } from "./imports/ui-reaches.ts";
import { picoName, publishedIn } from "./imports/package-exports.ts";
import { packageName, packageNames, scope } from "./imports/package-names.ts";
import { ownedPackageReaches } from "./imports/package-owners.ts";
import {
  exportedTestFiles,
  isHelper,
  isTesting,
  packageCodeProblem,
  type Packages,
  sourceFile,
  testFile,
  testImportProblem,
} from "./imports/test-import-rules.ts";

type LayerName =
  | "kernel-api"
  | "kernel"
  | "sqlite"
  | "fts"
  | "time-text"
  | "ulid"
  | "relay-channel"
  | "relay-service"
  | "page"
  | "desktop"
  | "mobile"
  | "plugin"
  | "page-build"
  | "host"
  | "daemon"
  | "runtime";

interface Layer {
  readonly dir: string;
  readonly imports: ReadonlyArray<LayerName>;
  readonly testImports?: ReadonlyArray<LayerName>;
  // The entries of plugins and of the page layer this layer's code imports: each plugin's /api entry
  // when unset, or any entry they export.
  readonly pluginEntries?: "exported";
}

const layers: Readonly<Record<LayerName, Layer>> = {
  "kernel-api": { dir: "packages/kernel-api", imports: [] },
  kernel: { dir: "packages/kernel", imports: ["kernel-api"] },
  sqlite: { dir: "packages/sqlite", imports: [] },
  fts: { dir: "packages/fts", imports: [] },
  "time-text": { dir: "packages/time-text", imports: [] },
  ulid: { dir: "packages/ulid", imports: [] },
  "relay-channel": { dir: "packages/relay-channel", imports: [] },
  "relay-service": { dir: "packages/relay-service", imports: ["relay-channel"] },
  // The front end that apps share, and the desktop and phone apps, clients of pico/server rather than plugins.
  // They come before plugin, whose plugins/* would read them as plugins/ui.
  page: {
    dir: "plugins/ui/page",
    imports: ["plugin", "relay-channel", "page-build"],
    testImports: ["kernel", "relay-service"],
    pluginEntries: "exported",
  },
  desktop: {
    dir: "plugins/ui/desktop",
    imports: ["page", "plugin", "page-build", "daemon"],
    testImports: ["kernel"],
    pluginEntries: "exported",
  },
  mobile: {
    dir: "plugins/ui/mobile",
    imports: ["page", "plugin", "relay-channel", "page-build", "daemon"],
    testImports: ["kernel", "relay-service"],
    pluginEntries: "exported",
  },
  plugin: {
    dir: "plugins/*",
    imports: ["kernel-api", "sqlite", "fts", "time-text", "ulid", "relay-channel", "plugin"],
    testImports: ["kernel", "relay-service"],
  },
  "page-build": { dir: "packages/page-build", imports: [] },
  host: {
    dir: "packages/host",
    imports: ["kernel-api", "kernel", "page-build"],
    testImports: ["plugin"],
  },
  daemon: { dir: "packages/daemon", imports: ["host", "kernel-api", "page-build"] },
  runtime: {
    dir: "packages/runtime",
    imports: ["daemon"],
    testImports: ["host", "plugin"],
    pluginEntries: "exported",
  },
};

const layerNames = Object.keys(layers) as ReadonlyArray<LayerName>;
const layerRoots = new Set(layerNames.map((layer) => layers[layer].dir.split("/")[0]));

export type Violation =
  | {
      readonly kind:
        | "layer"
        | "testImport"
        | "pluginReach"
        | "apiReach"
        | "uiReach"
        | "ownedImport";
      readonly file: string;
      readonly line: number;
      readonly specifier: string;
      readonly message: string;
    }
  | {
      readonly kind:
        | "noLayer"
        | "noPackage"
        | "exportedTestFile"
        | "packageName"
        | "ownedDependency";
      readonly file: string;
      readonly message: string;
    };

interface Package {
  readonly layer: LayerName;
  readonly root: string;
  readonly name: string;
}

export const packageOfPath = (path: string): Package | undefined => {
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
  const fixed = layerNames.find(
    (layer) => !layers[layer].dir.includes("*") && packageName(layers[layer].dir) === name,
  );
  if (fixed !== undefined) return { layer: fixed, root: layers[fixed].dir, name };
  const dir = layers.plugin.dir.replace("*", base);
  return existsSync(join(root, dir, "package.json"))
    ? { layer: "plugin", root: dir, name }
    : undefined;
};

const describeImports = (layer: LayerName): string => {
  const { imports, pluginEntries } = layers[layer];
  const allowed = imports.map((each) =>
    each !== "plugin"
      ? each
      : pluginEntries === undefined
        ? "other plugins' /api entries"
        : "plugins' exported entries",
  );
  return allowed.length === 0
    ? `layer ${layer} imports no other pico package`
    : `layer ${layer} imports only ${allowed.join(", ")}`;
};

const layerRule = `the layer table in scripts/check-deps.ts`;

const uiClient = "@usepico/ui/client";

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
    const { imports, testImports = [], pluginEntries } = layers[own.layer];
    if (!imports.includes(target.layer) && !(testCode && testImports.includes(target.layer)))
      return `it is layer ${target.layer}, and ${describeImports(own.layer)} (${layerRule})`;
    if (target.layer !== "plugin" && target.layer !== "page") return undefined;
    if (pluginEntries !== "exported") {
      const tests = testCode ? [`${target.name}/api`, target.name] : [];
      if (testCode && own.layer === "plugin" && specifier === `${target.name}/testing`)
        return undefined;
      if ([`${target.name}/api`, ...tests].includes(specifier) || specifier === uiClient)
        return undefined;
      const client = target.name === "@usepico/ui" ? `, and pico/ui also through ${uiClient}` : "";
      return `a plugin reaches another plugin only through its /api entry, ${target.name}/api${client} (${layerRule})`;
    }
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
        own !== undefined
          ? layerProblem(file, own, reach.specifier, testCode || isTesting(file, own))
          : undefined;
      if (layerWhy !== undefined) report("layer", file, reach, layerWhy);
      const why = testCode
        ? testImportProblem(packages, file, own, reach.specifier)
        : packageCodeProblem(packages, file, reach.specifier);
      if (why !== undefined) report("testImport", file, reach, why);
    }
  }
  return [
    ...violations,
    ...pluginReaches(root, files, {
      isPlugin: (name) => packageOfName(root, name)?.layer === "plugin",
      isHelperFile: (file) => isHelper(file, packageOfPath(file)),
    }),
    ...apiReaches(root, files),
    ...uiReaches(root, files),
    ...packageNames(root, files),
    ...ownedPackageReaches(root, files),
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
