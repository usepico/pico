import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

const repoRoot = dirname(import.meta.dirname);

const git = (root: string, args: ReadonlyArray<string>): Buffer => {
  const run = spawnSync("git", args, { cwd: root, maxBuffer: 1024 ** 3 });
  if (run.status !== 0)
    throw new Error(
      `git ${args.join(" ")} failed: ${run.error?.message ?? run.stderr.toString().trim()}`,
    );
  return run.stdout;
};

// git lists an untracked nested repository as its directory, whose files it does not look into.
const nestedFiles = (top: string, dir: string): ReadonlyArray<string> =>
  readdirSync(join(top, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.name === ".git"
      ? []
      : entry.isDirectory()
        ? nestedFiles(top, `${dir}${entry.name}/`)
        : entry.isFile() || entry.isSymbolicLink()
          ? [`${dir}${entry.name}`]
          : [],
  );

interface Worktree {
  readonly mode: string;
  readonly content: Buffer;
}

const worktreeOf = (top: string, path: string): Worktree | undefined => {
  const file = join(top, path);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info === undefined) return undefined;
  if (info.isSymbolicLink()) return { mode: "120000", content: Buffer.from(readlinkSync(file)) };
  if (info.isDirectory()) return { mode: "040000", content: Buffer.alloc(0) };
  return { mode: (info.mode & 0o111) !== 0 ? "100755" : "100644", content: readFileSync(file) };
};

const blobOf = (content: Buffer) =>
  createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

const stateOf = (top: string, path: string): string | undefined => {
  const now = worktreeOf(top, path);
  return now === undefined ? undefined : `${now.mode} ${blobOf(now.content)}`;
};

const flaggedPaths = (top: string): ReadonlyArray<string> =>
  git(top, ["ls-files", "-v", "-z"])
    .toString()
    .split("\0")
    .flatMap((line) => /^(?:S|[a-z]) (.+)$/su.exec(line)?.[1] ?? []);

// Each candidate is compared with the commit, never the index. diff-index lists a file whose stat
// changed but whose content did not, and trusts the index for a file marked skip-worktree or
// assume-unchanged, so those files are candidates too.
const trackedChanges = (top: string): ReadonlyArray<string> => {
  const committed = new Map<string, string | undefined>();
  const fields = git(top, ["diff-index", "-z", "HEAD"]).toString().split("\0");
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [mode, , blob] = (fields[index] ?? "").slice(1).split(" ");
    committed.set(fields[index + 1] ?? "", mode === "000000" ? undefined : `${mode} ${blob}`);
  }
  const flagged = flaggedPaths(top);
  if (flagged.length > 0) {
    for (const path of flagged) committed.set(path, undefined);
    const tree = git(top, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]).toString();
    for (const line of tree.split("\0")) {
      const [, mode, blob, path] = /^(\d+) \w+ ([0-9a-f]+)\t(.+)$/su.exec(line) ?? [];
      if (path !== undefined && committed.has(path)) committed.set(path, `${mode} ${blob}`);
    }
  }
  return [...committed].filter(([path, was]) => stateOf(top, path) !== was).map(([path]) => path);
};

// A dirty build is named by a hash of the working tree's paths that differ from the commit and their
// content there, so the same tree always builds the same name, staged or not, and different trees
// never share one. diff-index is plumbing: unlike git diff and git status, it never rewrites the index.
const changesOf = (root: string) => {
  const top = git(root, ["rev-parse", "--show-toplevel"]).toString().trim();
  const untracked = git(top, ["ls-files", "-z", "--others", "--exclude-standard", "--full-name"])
    .toString()
    .split("\0")
    .filter((path) => path !== "")
    .flatMap((path) => (path.endsWith("/") ? nestedFiles(top, path) : [path]));
  const paths = [...new Set([...trackedChanges(top), ...untracked])].toSorted();
  if (paths.length === 0) return undefined;
  const hash = createHash("sha256");
  for (const path of paths) {
    const now = worktreeOf(top, path);
    if (now === undefined) hash.update(`\0${path}\0deleted\0`);
    else hash.update(`\0${path}\0${now.mode}\0${now.content.length}\0`).update(now.content);
  }
  return hash.digest("hex").slice(0, 12);
};

export const runtimeVersion = (root: string): string => {
  const sha = git(root, ["rev-parse", "HEAD"]).toString().trim().slice(0, 12);
  const changes = changesOf(root);
  return changes === undefined ? sha : `${sha}-dirty-${changes}`;
};

// pi-natives computes its addon's path at run time, which bun build cannot follow. Its own standalone
// builds replace native/embedded-addon.js with a manifest of one addon and embed the addon's zstd
// frame, which pi-natives extracts on first load.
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

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code !== "ESRCH";
  }
};

// A caller that names itself in PICO_BUILD_PARENT removes its build directory, and its next run
// removes a killed run's; a build that outlives its caller stops before it writes into one again.
const stopWithParent = (parent: number) =>
  Effect.gen(function* () {
    while (alive(parent)) yield* Effect.sleep("200 millis");
    process.exit(1);
  });

if (import.meta.main) {
  const parent = Number(process.env.PICO_BUILD_PARENT);
  const watch = Number.isInteger(parent) && parent > 0;
  if (watch && !alive(parent)) process.exit(1);
  const watcher = watch ? Effect.runFork(stopWithParent(parent)) : undefined;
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
  }).finally(() =>
    watcher === undefined ? undefined : Effect.runPromise(Fiber.interrupt(watcher)),
  );
}
