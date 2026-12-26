import {
  chmodSync,
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildUi } from "./build-plugin.ts";
import { publishedIn } from "./imports/package-exports.ts";
import { shippedFrom } from "./release/shipped.ts";
import { importTypes, noSuchModuleFiles, tsconfigOf } from "./release/tsconfig.ts";
import { checkoutFiles, countedAsChange, releaseVersion } from "./release/version.ts";

const repoRoot = dirname(import.meta.dirname);
const usage = "usage: bun scripts/release.ts --out <dir>";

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
const stopWithoutParent = () => {
  const parent = Number(process.env.PICO_BUILD_PARENT);
  if (Number.isInteger(parent) && parent > 0 && !alive(parent)) process.exit(1);
};

const isTestFile = (path: string) => /\.test\.tsx?$/u.test(path) || /(?:^|\/)test\//u.test(path);

// A package's files, without those of a package in a directory below it.
const filesOf = (dir: string, files: ReadonlyArray<string>, packages: ReadonlySet<string>) =>
  files.filter((file) => {
    if (!file.startsWith(`${dir}/`) || isTestFile(file.slice(dir.length + 1))) return false;
    let owner = dirname(file);
    while (!packages.has(owner)) owner = dirname(owner);
    return owner === dir;
  });

const copied = (from: string, to: string) => {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to, constants.COPYFILE_FICLONE);
};

// Writes this checkout into a new directory to, one that runs by itself: the Bun that runs this script,
// pico's packages and the npm packages they need as they are installed here, the tsconfig.json that
// gives them one effect, and each plugin's ui.js beside its entry, where its hook names it.
export const writeRelease = async (checkout: string, to: string) => {
  const root = realpathSync(checkout);
  stopWithoutParent();
  const counted = countedAsChange(root, to);
  if (counted !== undefined) throw new Error(counted);
  mkdirSync(dirname(to), { recursive: true });
  mkdirSync(to);
  const out = realpathSync(to);
  const version = releaseVersion(root);
  const { packages, links } = shippedFrom(root);
  const files = checkoutFiles(root);
  const manifests = files.filter((file) => file.endsWith("/package.json"));
  const packageDirs = new Set(manifests.map((file) => dirname(file)));
  for (const { dir, own } of packages) {
    stopWithoutParent();
    if (own)
      for (const file of filesOf(dir, files, packageDirs))
        copied(join(root, file), join(out, file));
    else cpSync(join(root, dir), join(out, dir), { recursive: true, verbatimSymlinks: true });
  }
  for (const [path, target] of links) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    symlinkSync(relative(dirname(path), target), join(out, path));
  }
  for (const file of ["bunfig.toml", "LICENSE"]) copied(join(root, file), join(out, file));
  const runtime = join(out, process.platform === "win32" ? "pico-runtime.exe" : "pico-runtime");
  copied(realpathSync(process.execPath), runtime);
  chmodSync(runtime, 0o755);
  writeFileSync(
    join(out, "tsconfig.json"),
    `${JSON.stringify(tsconfigOf(root, packages), null, 2)}\n`,
  );
  for (const [name, text] of Object.entries(noSuchModuleFiles))
    writeFileSync(join(out, name), text);
  for (const name of importTypes)
    copied(join(root, `${name}.d.ts`), join(out, "types", name, "index.d.ts"));
  // Bun names each module in a bundle by its path from the working directory, and a window keeps a
  // page half under its sha256, so the same source must give the same bytes in every version.
  const cwd = process.cwd();
  process.chdir(out);
  try {
    for (const { dir } of packages.filter(({ own }) => own)) {
      const { entries } = publishedIn(root)(dir);
      const [main] = entries.get(".") ?? [];
      if (main === undefined || !entries.has("./ui")) continue;
      stopWithoutParent();
      writeFileSync(join(out, dirname(main), "ui.js"), await buildUi(join(out, dir)));
    }
  } finally {
    process.chdir(cwd);
  }
  if (releaseVersion(root) !== version)
    throw new Error(`${root} changed while its release was written; write it again`);
  writeFileSync(join(out, "release.json"), `${JSON.stringify({ version })}\n`);
};

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  if (values.out === undefined || values.out === "") {
    console.error(usage);
    process.exit(64);
  }
  await writeRelease(repoRoot, resolve(values.out));
}
