import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import * as Schema from "effect/Schema";

const stryker = "@stryker-mutator/core@10.2.0";
const strykerTemp = ".stryker-tmp";

export const help = `usage: bun run mutate:sweep <package dir>

Mutate each non-test file under <package dir>/src with Stryker, in place, run the
package's tests against each mutant, restore the files from git, and print each
mutant no test caught, then the count of mutants by status and the path of
Stryker's JSON report:

  file:line  mutator  original -> replacement

Run it by hand, one sweep at a time, on a package with no uncommitted changes
and no ignored files in src. It takes minutes; do not edit the package while
it runs.

A survivor is a real gap when a plausible single-point bug in src/ produces it
and a user of the package could observe it. Close each gap with one test change
and a catchwire mutant whose catcher is that test. These are not gaps:
  - the wording of a description, prompt or error message
  - values the type checker rejects: apply the rewrite and run bun run typecheck
  - rewrites that behave the same
  - a fault keyed to a test's own input, such as a condition on a value only
    that test passes, when other inputs take the same branch
`;

const Position = Schema.Struct({ line: Schema.Int, column: Schema.Int });
const Report = Schema.Struct({
  files: Schema.Record(
    Schema.String,
    Schema.Struct({
      source: Schema.String,
      mutants: Schema.Array(
        Schema.Struct({
          mutatorName: Schema.String,
          replacement: Schema.String,
          status: Schema.String,
          location: Schema.Struct({ start: Position, end: Position }),
        }),
      ),
    }),
  ),
});
export const parseReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));
type Report = typeof Report.Type;

const oneLine = (text: string): string => {
  const flat = text.replace(/\s+/gu, " ");
  return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat;
};

export const survivorLines = (report: Report): ReadonlyArray<string> =>
  Object.entries(report.files)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .flatMap(([file, { source, mutants }]) => {
      const lines = source.split("\n");
      const text = ({ start, end }: Report["files"][string]["mutants"][number]["location"]) =>
        start.line === end.line
          ? (lines[start.line - 1] ?? "").slice(start.column - 1, end.column - 1)
          : [
              (lines[start.line - 1] ?? "").slice(start.column - 1),
              ...lines.slice(start.line, end.line - 1),
              (lines[end.line - 1] ?? "").slice(0, end.column - 1),
            ].join("\n");
      return mutants
        .filter((mutant) => mutant.status === "Survived")
        .toSorted((a, b) => a.location.start.line - b.location.start.line)
        .map(
          (mutant) =>
            `${file}:${mutant.location.start.line}  ${mutant.mutatorName}  ${oneLine(text(mutant.location))} -> ${oneLine(mutant.replacement)}`,
        );
    });

export const counts = (report: Report): string => {
  const byStatus = new Map<string, number>();
  for (const { mutants } of Object.values(report.files))
    for (const { status } of mutants) byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
  const total = [...byStatus.values()].reduce((sum, count) => sum + count, 0);
  return `${total} mutants: ${[...byStatus].map(([status, count]) => `${count} ${status}`).join(", ")}`;
};

const fail = (message: string, code: number): never => {
  console.error(`mutate:sweep: ${message}`);
  process.exit(code);
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === "--help" || args[0] === "-h") {
    process.stdout.write(help);
    process.exit(0);
  }
  if (args.length !== 1) {
    process.stderr.write(help);
    process.exit(2);
  }
  const root = process.cwd();
  const dir = relative(root, resolve(args[0] ?? ""));
  if (!/^[\w./-]+$/u.test(dir))
    fail(`${dir}: a package dir may contain only letters, digits, and . _ / -`, 2);
  if (!existsSync(join(dir, "src"))) fail(`${dir}/src does not exist`, 2);
  try {
    mkdirSync(strykerTemp);
  } catch {
    fail(
      `${strykerTemp} exists: another sweep is running, or one was killed. Once none runs, restore the swept package with git checkout -- <package dir> and delete ${strykerTemp}.`,
      1,
    );
  }
  const refuse = (message: string) => {
    rmSync(strykerTemp, { recursive: true, force: true });
    fail(message, 1);
  };
  const status = spawnSync("git", ["status", "--porcelain", "-z", "--ignored", "--", dir], {
    encoding: "utf8",
  });
  if (status.status !== 0) refuse(`git status failed: ${status.stderr.trim()}`);
  const unrestorable = status.stdout
    .split("\0")
    .filter(
      (line) => line !== "" && (!line.startsWith("!! ") || line.startsWith(`!! ${dir}/src/`)),
    );
  if (unrestorable.length > 0)
    refuse(
      `${dir} has uncommitted changes or ignored files in src, and the sweep restores it from git when it ends; commit, stash or move them first:\n${unrestorable.join("\n")}`,
    );

  let work = "";
  try {
    work = mkdtempSync(join(tmpdir(), "mutate-sweep-"));
  } catch (error) {
    refuse(`cannot create a work dir: ${String(error)}`);
  }
  const config = join(work, "stryker.json");
  const reportFile = join(work, "report.json");
  const testTemp = join(work, "tmp");
  mkdirSync(testTemp);
  writeFileSync(
    config,
    JSON.stringify({
      testRunner: "command",
      commandRunner: { command: `bun --bun run vitest run --dir ${dir}` },
      mutate: [
        `${dir}/src/**/*.{ts,tsx}`,
        `!${dir}/src/**/*.test.{ts,tsx}`,
        `!${dir}/src/testing/**`,
      ],
      coverageAnalysis: "off",
      concurrency: 4,
      timeoutMS: 30_000,
      reporters: ["json", "progress"],
      jsonReporter: { fileName: reportFile },
      inPlace: true,
      tempDirName: strykerTemp,
      cleanTempDir: false,
      disableTypeChecks: false,
      plugins: [],
      checkers: [],
    }),
  );

  const run = spawn(process.execPath, ["x", stryker, "run", config], {
    stdio: "inherit",
    detached: true,
    env: { ...process.env, TMPDIR: testTemp },
  });
  const exitCodes = { SIGINT: 130, SIGTERM: 143 } as const;
  let signalled: keyof typeof exitCodes | undefined;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      signalled = signal;
      // Throws when Stryker's process group has already exited.
      try {
        if (run.pid !== undefined) process.kill(-run.pid, "SIGKILL");
      } catch {}
    });
  run.on("exit", (code) => {
    if (spawnSync("git", ["checkout", "--", dir], { stdio: "inherit" }).status !== 0)
      fail(
        `git checkout -- ${dir} failed, so ${dir} may still hold mutated code. Kept ${strykerTemp}, which holds Stryker's backups and the lock, and ${work}. Restore ${dir} with git checkout -- ${dir}, then delete ${strykerTemp}.`,
        1,
      );
    rmSync(strykerTemp, { recursive: true, force: true });
    rmSync(config);
    rmSync(testTemp, { recursive: true, force: true });
    if (signalled !== undefined || code !== 0) {
      rmSync(work, { recursive: true, force: true });
      if (signalled !== undefined) process.exit(exitCodes[signalled]);
      fail(`stryker exited with code ${code}`, 1);
    }
    const report = parseReport(readFileSync(reportFile, "utf8"));
    for (const line of survivorLines(report)) console.log(line);
    console.log(`${dir}: ${counts(report)}. Stryker's report: ${reportFile}`);
  });
}
