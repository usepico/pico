import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  digestOf,
  loadRecorder,
  manifest,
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

const entry = "dist/index.js";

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

const bundled = async (main: string, dir: string) => {
  const { plugin, loaded, read } = loadRecorder();
  const build = await Bun.build({
    entrypoints: [main],
    target: "bun",
    format: "esm",
    plugins: [oneCopyFrom(dir), plugin],
  });
  const [bundle, ...rest] = build.outputs;
  if (bundle === undefined || rest.length > 0)
    throw new Error(`bundling ${dir} made ${build.outputs.length} files, not one`);
  return { code: new Uint8Array(await bundle.arrayBuffer()), loaded, read };
};

// What package.json asks the build for: the entry to bundle and the package.json to write beside it.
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
  const [kernelApi, effect] = shared.map((name) => versionFrom(name, dir));
  const pico = { entry, kernelApi, effect };
  const pkg = `${JSON.stringify({ name: source.name, type: "module", pico }, null, 2)}\n`;
  return { main: join(dir, main), pkg, hook: source.pico };
};

// A source that changes while bun builds would leave the bundle of the old one under the new one's
// version, so the build runs again until the sources read the same before and after it.
const builtStable = async (dir: string) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const { main, pkg, hook } = planOf(dir);
    const before = snapshotOf(sourcesOf(main, dir), dir);
    const { code, loaded, read } = await bundled(main, dir);
    const added = await addedFiles(dir, hook);
    const after = snapshotOf([...sourcesOf(main, dir), ...loaded], dir);
    if (unchangedSince(before, read, after))
      return { pkg, code, added, inputs: digestOf(after, dir) };
  }
  throw new Error(`${dir} changed each time it was built; build it again`);
};

export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const { pkg, code, added, inputs } = await builtStable(dir);
  // The version names what the bundle is built from: bun, this script, the sources, the package.json
  // files and configs bun compiles them with, and the files beside it with their modes.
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
    writeFileSync(join(temp, entry), code);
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
