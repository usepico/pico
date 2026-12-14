import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const repoRoot = dirname(import.meta.dirname);

const git = (root: string, args: ReadonlyArray<string>): string => {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  return run.stdout;
};

export const runtimeVersion = (root: string): string => {
  const sha = git(root, ["rev-parse", "HEAD"]).trim().slice(0, 12);
  return git(root, ["status", "--porcelain", "--untracked-files=normal"]) === ""
    ? sha
    : `${sha}-dirty`;
};

// pi-natives finds its addon on a path it computes at run time, which bun build cannot follow. Its
// own standalone builds replace native/embedded-addon.js with a manifest of the target's addon and
// embed the addon's zstd frame; pi-natives extracts it on first load. The addon comes from the
// target's leaf package beside the pi-natives being bundled.
const embedNativeAddon = (platform: string, arch: string): Bun.BunPlugin => ({
  name: "embed-pi-natives-addon",
  setup(build) {
    const frames = new Map<string, Uint8Array>();
    build.onLoad(
      { filter: /[\\/]@oh-my-pi[\\/]pi-natives[\\/]native[\\/]embedded-addon\.js$/u },
      ({ path }) => {
        const natives = dirname(dirname(path));
        const { version } = JSON.parse(readFileSync(join(natives, "package.json"), "utf8"));
        const platformTag = `${platform}-${arch}`;
        const filename = `pi_natives.${platformTag}.node`;
        const leaf = Bun.resolveSync(`@oh-my-pi/pi-natives-${platformTag}/package.json`, natives);
        const bytes = readFileSync(join(dirname(leaf), filename));
        const frame = `${version}/${filename}.zst`;
        frames.set(frame, Bun.zstdCompressSync(bytes, { level: 3 }));
        const file = {
          filename,
          size: bytes.length,
          hash: Bun.hash.xxHash64(bytes).toString(16).padStart(16, "0"),
        };
        return {
          loader: "js",
          contents: [
            `import zstdPath from ${JSON.stringify(`pi-natives-addon:${frame}`)} with { type: "file" };`,
            `export const embeddedAddon = { platformTag: ${JSON.stringify(platformTag)}, version: ${JSON.stringify(version)}, file: { ...${JSON.stringify(file)}, zstdPath } };`,
          ].join("\n"),
        };
      },
    );
    build.onResolve({ filter: /^pi-natives-addon:/u }, ({ path }) => ({
      path: path.slice("pi-natives-addon:".length),
      namespace: "pi-natives-addon",
    }));
    build.onLoad({ filter: /.*/u, namespace: "pi-natives-addon" }, ({ path }) => {
      const contents = frames.get(path);
      if (contents === undefined) throw new Error(`no pi-natives addon frame ${path}`);
      return { loader: "file", contents };
    });
  },
});

if (import.meta.main) {
  const { values } = parseArgs({
    options: { outfile: { type: "string", default: join(repoRoot, "dist", "pico-runtime") } },
  });
  const outfile = resolve(values.outfile);
  mkdirSync(dirname(outfile), { recursive: true });
  // bun build writes a temporary file into the working directory, so the build runs beside the output.
  process.chdir(dirname(outfile));
  await Bun.build({
    entrypoints: [join(repoRoot, "packages", "runtime", "src", "main.ts")],
    compile: { outfile, autoloadDotenv: false, autoloadBunfig: false },
    define: { PICO_RUNTIME_VERSION: JSON.stringify(runtimeVersion(repoRoot)) },
    plugins: [embedNativeAddon(process.platform, process.arch)],
  });
}
