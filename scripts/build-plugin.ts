import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const shared = ["@usepico/kernel-api", "effect"] as const;

const sharedImport = /^(?:effect|@usepico\/kernel-api)(?:\/|$)/u;

const manifest = (file: string): { readonly name?: unknown; readonly [key: string]: unknown } =>
  JSON.parse(readFileSync(file, "utf8"));

// The version of the copy of a package that an import from dir resolves to.
const versionFrom = (name: string, dir: string): string => {
  let at = dirname(Bun.resolveSync(name, dir));
  while (
    !existsSync(join(at, "package.json")) ||
    manifest(join(at, "package.json")).name !== name
  ) {
    if (dirname(at) === at) throw new Error(`${name} resolves from ${dir} to no package.json`);
    at = dirname(at);
  }
  const { version } = manifest(join(at, "package.json"));
  if (typeof version !== "string") throw new Error(`${at}/package.json has no version`);
  return version;
};

// Every import of effect or @usepico/kernel-api, including kernel-api's own imports of effect, resolves
// from the plugin's directory, so the bundle holds one copy of each: the one package.json records.
const oneCopyFrom = (dir: string): Bun.BunPlugin => ({
  name: "one-copy-from-the-plugin",
  setup(build) {
    build.onResolve({ filter: sharedImport }, ({ path }) => ({ path: Bun.resolveSync(path, dir) }));
  },
});

// Bun lists its own modules, such as bun and bun:sqlite, among node:module's builtinModules.
const builtin = new RegExp(`^(?:node:|(?:${builtinModules.join("|")})$)`, "u");

const noBuiltins: Bun.BunPlugin = {
  name: "no-builtins-on-the-device",
  setup(build) {
    build.onResolve({ filter: builtin }, ({ path, importer }) => {
      throw new Error(
        `${realpathSync(importer)} imports "${path}", a Node or Bun builtin, which device code cannot import`,
      );
    });
  },
};

const loaders: Readonly<Record<string, "ts" | "tsx" | "js" | "jsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
};

// Every file the module imports, directly or not, resolved the way the bundle resolves them. bun build
// leaves out a different few of these from one run to the next, and orders some module initializers
// differently, so neither its output nor its own list of inputs names what a bundle is built from.
const sourcesOf = (main: string, dir: string): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const queue = [main];
  for (const file of queue) {
    if (seen.has(file)) continue;
    seen.add(file);
    const loader = loaders[extname(file)];
    if (loader === undefined) continue;
    const imports = new Bun.Transpiler({ loader }).scanImports(readFileSync(file, "utf8"));
    for (const { path } of imports) {
      let resolved: string;
      try {
        resolved = Bun.resolveSync(path, sharedImport.test(path) ? dir : dirname(file));
      } catch {
        continue;
      }
      if (isAbsolute(resolved)) queue.push(resolved);
    }
  }
  return [...seen].toSorted();
};

// A package an extends names resolves the way TypeScript resolves it: from the node_modules above the
// config, to the file its subpath names, else the file its package.json's tsconfig field names, else
// its tsconfig.json.
const extendedPackage = (name: string, from: string): string | undefined => {
  const parts = name.split("/");
  const scope = name.startsWith("@") ? 2 : 1;
  const pkg = parts.slice(0, scope).join("/");
  const subpath = parts.slice(scope).join("/");
  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", pkg);
    if (existsSync(join(root, "package.json"))) {
      if (subpath !== "") return join(root, subpath);
      const { tsconfig } = manifest(join(root, "package.json"));
      return join(root, typeof tsconfig === "string" ? tsconfig : "tsconfig.json");
    }
    if (dirname(dir) === dir) return undefined;
  }
};

const extendsOf = (config: string): ReadonlyArray<string> => {
  try {
    const parsed: unknown = Bun.JSONC.parse(readFileSync(config, "utf8"));
    const extended =
      typeof parsed === "object" && parsed !== null && "extends" in parsed ? parsed.extends : [];
    return [extended].flat().filter((name) => typeof name === "string");
  } catch {
    return [];
  }
};

// The tsconfig.json or jsconfig.json bun build reads for a source: the nearest one above it, with
// the files its extends names, which can change how bun compiles the source. An extends that names no
// file this script finds is left out; its name is in the config that names it.
const configsOf = (source: string): ReadonlyArray<string> => {
  let nearest: string | undefined;
  for (let dir = dirname(source); nearest === undefined; dir = dirname(dir)) {
    nearest = ["tsconfig.json", "jsconfig.json"]
      .map((name) => join(dir, name))
      .find((file) => existsSync(file));
    if (dirname(dir) === dir) break;
  }
  const configs = nearest === undefined ? [] : [nearest];
  for (const config of configs) {
    for (const name of extendsOf(config)) {
      const named =
        name.startsWith(".") || isAbsolute(name)
          ? resolve(dirname(config), name)
          : extendedPackage(name, dirname(config));
      const file =
        named === undefined
          ? undefined
          : [named, `${named}.json`].find((path) =>
              statSync(path, { throwIfNoEntry: false })?.isFile(),
            );
      if (file !== undefined && !configs.includes(file)) configs.push(file);
    }
  }
  return configs;
};

// The package.json above a source, whose fields such as sideEffects change what bun bundles of it.
const packageOf = (source: string): ReadonlyArray<string> => {
  for (let dir = dirname(source); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return [join(dir, "package.json")];
    if (dirname(dir) === dir) return [];
  }
};

const entry = "dist/index.js";
const device = "dist/device.js";

interface Added {
  readonly path: string;
  readonly from: string;
}

// A package lists the files it needs beside its bundle through the module its package.json names in
// pico.files, whose files() maps each path in the version directory to the file to copy there.
const addedFiles = async (dir: string, pico: unknown): Promise<ReadonlyArray<Added>> => {
  const hook =
    typeof pico === "object" && pico !== null && "files" in pico ? pico.files : undefined;
  if (hook === undefined) return [];
  if (typeof hook !== "string") throw new Error(`${dir}/package.json: pico.files is not a path`);
  const { files } = await import(join(dir, hook));
  if (typeof files !== "function") throw new Error(`${join(dir, hook)} exports no files function`);
  const listed: unknown = await files({ platform: process.platform, arch: process.arch });
  if (typeof listed !== "object" || listed === null)
    throw new Error(`files() of ${join(dir, hook)} returned no map of paths to files`);
  return Object.entries(listed)
    .map(([path, from]) => {
      const inside = normalize(path);
      if (
        isAbsolute(path) ||
        inside.startsWith("..") ||
        inside === "package.json" ||
        inside.startsWith(normalize(`${dirname(entry)}/`))
      )
        throw new Error(
          `files() of ${join(dir, hook)} names ${path}, which the build owns or is outside the version directory`,
        );
      if (typeof from !== "string" || !existsSync(from))
        throw new Error(
          `files() of ${join(dir, hook)} maps ${path} to ${String(from)}, which does not exist`,
        );
      return { path: inside, from };
    })
    .toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

const bundled = async (dir: string, config: Bun.BuildConfig) => {
  const build = await Bun.build(config);
  const [bundle, ...rest] = build.outputs;
  if (bundle === undefined || rest.length > 0)
    throw new Error(`bundling ${dir} made ${build.outputs.length} files, not one`);
  return new Uint8Array(await bundle.arrayBuffer());
};

const daemonBundle = (main: string, dir: string) =>
  bundled(dir, { entrypoints: [main], target: "bun", format: "esm", plugins: [oneCopyFrom(dir)] });

// A client shell evaluates its plugins' device code with new Function("module", "exports", code)
// in a JavaScript engine that has no require, no module loader and no Node or Bun builtins.
const deviceBundle = async (main: string, dir: string) => {
  const code = await bundled(dir, {
    entrypoints: [main],
    target: "browser",
    format: "cjs",
    minify: true,
    plugins: [noBuiltins, oneCopyFrom(dir)],
  }).catch((error: unknown) => {
    if (!(error instanceof AggregateError)) throw error;
    const messages = error.errors.map((cause) => `\n  ${String(cause.message)}`);
    throw new Error(`${dir}: bundling its device code failed:${messages.join("")}`);
  });
  if (new TextDecoder().decode(code).includes("require("))
    throw new Error(
      `${dir}: its device bundle calls require(), which no device defines; a module it bundles may require a name computed at run time`,
    );
  return code;
};

interface Target {
  readonly path: string;
  readonly main: string;
  readonly bundle: (main: string, dir: string) => Promise<Uint8Array>;
}

// A digest of the sources the bundles are built from, the package.json files above them and the
// configs bun compiles them with.
const inputsOf = (targets: ReadonlyArray<Target>, dir: string) => {
  const hash = createHash("sha256");
  const sources = [...new Set(targets.flatMap(({ main }) => sourcesOf(main, dir)))];
  const read = new Set([...sources, ...sources.flatMap(packageOf), ...sources.flatMap(configsOf)]);
  for (const file of [...read].toSorted())
    hash.update(`\0${relative(dir, file)}\0`).update(readFileSync(file));
  return hash.digest("hex");
};

// A source that changes while bun builds would leave the bundle of the old one under the new one's
// version, so the build runs again until the sources read the same before and after it.
const builtStable = async (targets: ReadonlyArray<Target>, dir: string, pico: unknown) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const before = inputsOf(targets, dir);
    const bundles = await Promise.all(
      targets.map(async ({ path, main, bundle }) => ({ path, code: await bundle(main, dir) })),
    );
    const added = await addedFiles(dir, pico);
    const inputs = inputsOf(targets, dir);
    if (inputs === before) return { bundles, added, inputs };
  }
  throw new Error(`${dir} changed each time it was built; build it again`);
};

export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const source = manifest(join(dir, "package.json"));
  const exported = source.exports;
  const main =
    typeof exported === "string"
      ? exported
      : typeof exported === "object" && exported !== null && "." in exported
        ? exported["."]
        : undefined;
  if (typeof source.name !== "string") throw new Error(`${dir}/package.json has no name`);
  if (typeof main !== "string") throw new Error(`${dir}/package.json exports no "." entry`);
  const deviceMain =
    typeof exported === "object" && exported !== null && "./device" in exported
      ? exported["./device"]
      : undefined;
  if (deviceMain !== undefined && typeof deviceMain !== "string")
    throw new Error(`${dir}/package.json exports a "./device" entry that is not a path`);
  const targets: ReadonlyArray<Target> = [
    { path: entry, main: join(dir, main), bundle: daemonBundle },
    ...(deviceMain === undefined
      ? []
      : [{ path: device, main: join(dir, deviceMain), bundle: deviceBundle }]),
  ];
  const [kernelApi, effect] = shared.map((name) => versionFrom(name, dir));
  const pico =
    deviceMain === undefined ? { entry, kernelApi, effect } : { entry, device, kernelApi, effect };
  const pkg = `${JSON.stringify({ name: source.name, type: "module", pico }, null, 2)}\n`;
  const { bundles, added, inputs } = await builtStable(targets, dir, source.pico);
  // The version names what the bundle is built from: bun, this script, the sources, the package.json
  // files and configs bun compiles them with, and the files beside the bundle with their modes.
  const hash = createHash("sha256")
    .update(`${Bun.version}\0`)
    .update(readFileSync(import.meta.filename))
    .update(pkg)
    .update(inputs);
  for (const { path, from } of added)
    hash.update(`\0${path}\0${statSync(from).mode & 0o777}\0`).update(readFileSync(from));
  const version = hash.digest("hex");
  const versionDir = join(resolve(out), version.slice(0, 12));
  if (!existsSync(versionDir)) {
    mkdirSync(resolve(out), { recursive: true });
    const temp = mkdtempSync(join(resolve(out), ".build-"));
    mkdirSync(join(temp, dirname(entry)));
    for (const { path, code } of bundles) writeFileSync(join(temp, path), code);
    writeFileSync(join(temp, "package.json"), pkg);
    for (const { path, from } of added) {
      mkdirSync(dirname(join(temp, path)), { recursive: true });
      copyFileSync(from, join(temp, path));
    }
    renameSync(temp, versionDir);
  }
  return { version: version.slice(0, 12), dir: versionDir };
};

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" } },
  });
  const [packageDir, ...extra] = positionals;
  if (packageDir === undefined || extra.length > 0 || values.out === undefined) {
    console.error("usage: bun scripts/build-plugin.ts <package-dir> --out <dir>");
    process.exit(64);
  }
  console.log((await buildPlugin(packageDir, values.out)).version);
}
