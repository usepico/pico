import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const shared = ["@pico/kernel-api", "effect"] as const;

const sharedImport = /^(?:effect|@pico\/kernel-api)(?:\/|$)/u;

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

// Every import of effect or @pico/kernel-api, including kernel-api's own imports of effect, resolves
// from the plugin's directory, so the bundle holds one copy of each: the one package.json records.
const oneCopyFrom = (dir: string): Bun.BunPlugin => ({
  name: "one-copy-from-the-plugin",
  setup(build) {
    build.onResolve({ filter: sharedImport }, ({ path }) => ({ path: Bun.resolveSync(path, dir) }));
  },
});

export const buildPlugin = async (
  packageDir: string,
  out: string,
): Promise<{ readonly version: string; readonly dir: string }> => {
  const dir = resolve(packageDir);
  const source = manifest(join(dir, "package.json"));
  const exported = source.exports;
  const entry =
    typeof exported === "string"
      ? exported
      : typeof exported === "object" && exported !== null && "." in exported
        ? exported["."]
        : undefined;
  if (typeof source.name !== "string") throw new Error(`${dir}/package.json has no name`);
  if (typeof entry !== "string") throw new Error(`${dir}/package.json exports no "." entry`);
  const build = await Bun.build({
    entrypoints: [join(dir, entry)],
    target: "bun",
    format: "esm",
    plugins: [oneCopyFrom(dir)],
  });
  const [bundle, ...rest] = build.outputs;
  if (bundle === undefined || rest.length > 0)
    throw new Error(`bundling ${dir} made ${build.outputs.length} files, not one`);
  const code = new Uint8Array(await bundle.arrayBuffer());
  const [kernelApi, effect] = shared.map((name) => versionFrom(name, dir));
  const pkg = `${JSON.stringify(
    { name: source.name, type: "module", pico: { entry: "index.js", kernelApi, effect } },
    null,
    2,
  )}\n`;
  const version = createHash("sha256").update(code).update("\0").update(pkg).digest("hex");
  const target = join(resolve(out), version.slice(0, 12));
  if (!existsSync(target)) {
    mkdirSync(resolve(out), { recursive: true });
    const temp = mkdtempSync(join(resolve(out), ".build-"));
    writeFileSync(join(temp, "index.js"), code);
    writeFileSync(join(temp, "package.json"), pkg);
    renameSync(temp, target);
  }
  return { version: version.slice(0, 12), dir: target };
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
