import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const vitestScript = /^bun run (test:all|test:large)( --shard=\d+\/\d+)?$/u;
const reporter = join(import.meta.dirname, "failed-files-reporter.ts");

// Naming a reporter replaces Vitest's default list, so the default ones are named again.
const defaultReporters =
  process.env["GITHUB_ACTIONS"] === "true"
    ? ["--reporter=default", "--reporter=github-actions"]
    : ["--reporter=default"];

const succeeds = (command: string, args: readonly string[], env: NodeJS.ProcessEnv): boolean =>
  spawnSync(command, args, { stdio: ["ignore", "inherit", "inherit"], env }).status === 0;

const failedFiles = (path: string): readonly string[] => {
  try {
    const files: unknown = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(files) ? files.filter((file) => typeof file === "string") : [];
  } catch {
    return [];
  }
};

interface Invocation {
  readonly program: string;
  readonly args: readonly string[];
}

// Returns the second attempt, or undefined when the command passed.
const firstAttempt = (command: string): Invocation | undefined => {
  const [, script, shard] = vitestScript.exec(command) ?? [];
  if (script === undefined)
    return succeeds("bash", ["-c", command], process.env)
      ? undefined
      : { program: "bash", args: ["-c", command] };
  const dir = mkdtempSync(join(tmpdir(), "run-twice-"));
  const path = join(dir, "failed-files.json");
  const env = { ...process.env, RUN_TWICE_FAILED_FILES: path };
  const run = ["run", script];
  const sharded = shard === undefined ? [] : [shard.trim()];
  const passed = succeeds(
    "bun",
    [...run, ...sharded, ...defaultReporters, `--reporter=${reporter}`],
    env,
  );
  const files = passed ? [] : failedFiles(path);
  rmSync(dir, { recursive: true, force: true });
  if (passed) return undefined;
  if (files.length > 0) console.log(`Failed files:\n${files.join("\n")}`);
  // Named files are given without the shard, or Vitest splits them again and may skip some. With no file
  // named the whole run repeats, and its shard with it.
  return {
    program: "bun",
    args: [...run, ...defaultReporters, ...(files.length > 0 ? files : sharded)],
  };
};

let failed = false;
for (const command of (process.env["COMMANDS"] ?? "").split("\n").map((line) => line.trim())) {
  if (command === "") continue;
  const again = firstAttempt(command);
  if (again === undefined) continue;
  console.log(`Failed once, running again: ${command}`);
  if (succeeds(again.program, again.args, process.env)) {
    console.log(`::warning title=Passed on the second attempt::${command}`);
  } else {
    console.log(`::error title=Failed twice::${command}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
