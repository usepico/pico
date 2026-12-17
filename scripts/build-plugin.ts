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
import { dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "@babel/parser";
import { traverseFast } from "@babel/types";
import {
  contentOf,
  digestOf,
  manifest,
  realOf,
  type Snapshot,
  sharedImport,
  snapshotOf,
  sourcesOf,
  unchangedSince,
} from "./bundle-inputs.ts";

const shared = ["@usepico/kernel-api", "effect"] as const;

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

const builtin = new RegExp(`^(?:node:|bun:|(?:${builtinModules.join("|")})$)`, "u");

const noBuiltins: Bun.BunPlugin = {
  name: "no-builtins-on-the-device",
  setup(build) {
    build.onResolve({ filter: builtin }, ({ path, importer }) => {
      throw new Error(
        `${realpathSync(importer)} imports "${path}"; device code cannot import Node or Bun builtins`,
      );
    });
  },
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

interface Built {
  readonly code: Uint8Array;
  readonly loaded: Snapshot;
}

// The files bun loads, read as it loads them, include those a browser condition or field resolves an
// import to, which the walk in bundle-inputs.ts, resolving the way bun runs code, does not reach.
const bundled = async (dir: string, config: Bun.BuildConfig): Promise<Built> => {
  const loaded = new Map<string, string>();
  const build = await Bun.build({
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      {
        name: "record-loaded-files",
        setup(builder) {
          builder.onLoad({ filter: /.*/u }, ({ path }) => {
            loaded.set(realOf(path), contentOf(path));
            return undefined;
          });
        },
      },
    ],
  });
  const [bundle, ...rest] = build.outputs;
  if (bundle === undefined || rest.length > 0)
    throw new Error(`bundling ${dir} made ${build.outputs.length} files, not one`);
  return { code: new Uint8Array(await bundle.arrayBuffer()), loaded };
};

const daemonBundle = (main: string, dir: string) =>
  bundled(dir, { entrypoints: [main], target: "bun", format: "esm", plugins: [oneCopyFrom(dir)] });

// A device parses its code as the body of a function, where import.meta is a syntax error, and runs
// it where no require or module loader exists.
const unrunnable = (dir: string, code: string): "require" | "import" | undefined => {
  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(code, {
      sourceType: "script",
      allowReturnOutsideFunction: true,
      createImportExpressions: true,
    });
  } catch (error) {
    throw new Error(
      `${dir}: its device bundle does not parse as the body of a function, which a device evaluates it as: ${String(error instanceof Error ? error.message : error)}`,
    );
  }
  let call: "require" | "import" | undefined;
  traverseFast(ast.program, (node) => {
    if (node.type === "ImportExpression") call = "import";
    else if (
      node.type === "CallExpression" &&
      node.callee.type === "Identifier" &&
      node.callee.name === "require"
    )
      call = "require";
    else return;
    return traverseFast.stop;
  });
  return call;
};

// A client shell evaluates its plugins' device code with new Function("module", "exports", code)
// in a JavaScript engine that has no require, no module loader and no Node or Bun builtins.
const deviceBundle = async (main: string, dir: string) => {
  const built = await bundled(dir, {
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
  const call = unrunnable(dir, new TextDecoder().decode(built.code));
  if (call !== undefined)
    throw new Error(
      `${dir}: its device bundle calls ${call}(), which no device defines; a module it bundles may ${call} a name computed at run time`,
    );
  return built;
};

interface Target {
  readonly path: string;
  readonly main: string;
  readonly bundle: (main: string, dir: string) => Promise<Built>;
}

// What package.json asks the build for: the bundles and the package.json to write beside them.
const planOf = (dir: string) => {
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
  return { targets, pkg, hook: source.pico };
};

// A source that changes while bun builds would leave the bundle of the old one under the new one's
// version, so the build runs again until the sources read the same before and after it.
const builtStable = async (dir: string) => {
  let previous: ReadonlyArray<string> = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const { targets, pkg, hook } = planOf(dir);
    const walked = targets.flatMap(({ main }) => sourcesOf(main, dir));
    const before = snapshotOf([...walked, ...previous], dir);
    const bundles = await Promise.all(
      targets.map(async ({ path, main, bundle }) => ({ path, main, ...(await bundle(main, dir)) })),
    );
    const added = await addedFiles(dir, hook);
    const loaded = new Map(bundles.flatMap((built) => [...built.loaded]));
    const after = snapshotOf(
      bundles.flatMap((built) => [...sourcesOf(built.main, dir), ...built.loaded.keys()]),
      dir,
    );
    if (unchangedSince(before, loaded, after))
      return { pkg, bundles, added, inputs: digestOf(after, dir) };
    previous = [...loaded.keys()];
  }
  throw new Error(`${dir} changed each time it was built; build it again`);
};

export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const { pkg, bundles, added, inputs } = await builtStable(dir);
  // The version names what the bundles are built from: bun, this script, the sources, the package.json
  // files and configs bun compiles them with, and the files beside them with their modes.
  const hash = createHash("sha256")
    .update(`${Bun.version}\0`)
    .update(readFileSync(import.meta.filename))
    .update(readFileSync(new URL("bundle-inputs.ts", import.meta.url)))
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
