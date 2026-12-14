import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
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

if (import.meta.main) {
  const { values } = parseArgs({
    options: { outfile: { type: "string", default: join(repoRoot, "dist", "pico-runtime") } },
  });
  const outfile = resolve(values.outfile);
  mkdirSync(dirname(outfile), { recursive: true });
  // bun build writes a temporary file into its working directory, so it runs beside the output and
  // takes the repo's bunfig.toml by path.
  const built = spawnSync(
    process.execPath,
    [
      `--config=${join(repoRoot, "bunfig.toml")}`,
      "build",
      "--compile",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      `--define=PICO_RUNTIME_VERSION=${JSON.stringify(runtimeVersion(repoRoot))}`,
      `--outfile=${outfile}`,
      join(repoRoot, "packages", "runtime", "src", "main.ts"),
    ],
    { cwd: dirname(outfile), stdio: "inherit" },
  );
  process.exit(built.status ?? 1);
}
