import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Catcher, typecheckVerdict, type Verdict, vitestVerdict } from "./mutate-catchers.ts";
import {
  type Applied,
  check,
  decodeCatalog,
  exitCode,
  type Mutant,
  type Report,
  render,
  restore,
  run,
  type Workspace,
} from "./mutate-runner.ts";

const root = dirname(import.meta.dirname);
const usage = "usage: bun run mutate [area...] [--only <id>] [--check]";

const catalogGlobs = ["packages/*/test/mutants/*.ts", "scripts/mutants/*.ts"];
const areaOf = (file: string): string =>
  file.startsWith("scripts/") ? "scripts" : (file.split("/")[1] ?? file);

const loadCatalogs = async (): Promise<ReadonlyMap<string, ReadonlyArray<Mutant>>> => {
  const files = catalogGlobs
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })])
    .toSorted();
  const areas = new Map<string, Mutant[]>();
  for (const file of files) {
    const area = areaOf(file);
    const module: { readonly default?: unknown } = await import(join(root, file));
    try {
      areas.set(area, [...(areas.get(area) ?? []), ...decodeCatalog(area, module.default)]);
    } catch (error) {
      console.error(`mutate: ${file} is not a mutant catalog: ${String(error)}`);
      process.exit(2);
    }
  }
  return areas;
};

let current: Bun.Subprocess | undefined;

const spawn = async (command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NO_COLOR: "1" },
  });
  current = child;
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  current = undefined;
  return { output: `${stdout}${stderr}`, code };
};

const runVitest = async (
  catcher: { readonly test: string; readonly title: string },
  dir: string,
): Promise<Verdict> => {
  const outputFile = join(dir, "vitest.json");
  rmSync(outputFile, { force: true });
  const { output, code } = await spawn([
    "bun",
    "run",
    "test:all",
    catcher.test,
    "-t",
    catcher.title,
    "--maxWorkers=1",
    "--reporter=json",
    "--reporter=dot",
    `--outputFile.json=${outputFile}`,
  ]);
  const json = existsSync(outputFile) ? readFileSync(outputFile, "utf8") : undefined;
  return vitestVerdict({ code, json, output });
};

const files: Pick<Workspace, "read" | "exists" | "write"> = {
  read: (file) => {
    const path = join(root, file);
    return existsSync(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : undefined;
  },
  exists: (path) => existsSync(join(root, path)),
  write: (file, text) => writeFileSync(join(root, file), text),
};

const workspace = (scratch: string): Workspace => ({
  ...files,
  changes: async () => {
    const { output, code } = await spawn(["git", "status", "--porcelain", "--untracked-files=all"]);
    if (code !== 0) throw new Error(`git status failed: ${output}`);
    return output
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => ({ status: line.slice(0, 2), path: line.slice(3) }));
  },
  run: async (catcher: Catcher) =>
    "test" in catcher
      ? runVitest(catcher, scratch)
      : typecheckVerdict(catcher, await spawn(["bun", "run", "typecheck"]), files.read),
  log: (line) => console.log(line),
  now: () => performance.now(),
});

if (import.meta.main) {
  const args = process.argv.slice(2);
  const options = { areas: [] as string[], only: undefined as string | undefined, check: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--check") options.check = true;
    else if (arg === "--only" && args[i + 1] !== undefined) options.only = args[++i];
    else if (arg.startsWith("-")) {
      console.error(usage);
      process.exit(2);
    } else options.areas.push(arg);
  }
  const catalogs = await loadCatalogs();
  const unknown = options.areas.filter((area) => !catalogs.has(area));
  if (unknown.length > 0) {
    console.error(
      `mutate: no catalog for ${unknown.join(", ")}; areas: ${[...catalogs.keys()].join(", ")}`,
    );
    process.exit(2);
  }
  const mutants = [...catalogs]
    .filter(([area]) => options.areas.length === 0 || options.areas.includes(area))
    .flatMap(([, ofArea]) => ofArea)
    .filter((mutant) => options.only === undefined || mutant.id === options.only);
  if (mutants.length === 0) {
    console.error(
      `mutate: no mutant ${options.only === undefined ? "selected" : `has the id ${options.only}`}`,
    );
    process.exit(2);
  }
  const print = (report: Report): never => {
    for (const line of render(report)) (exitCode(report) === 0 ? console.log : console.error)(line);
    return process.exit(exitCode(report));
  };
  if (options.check) print(check(mutants, files));
  const scratch = mkdtempSync(join(tmpdir(), "pico-mutate-"));
  const applied: Applied = new Map();
  const stop = (signal: NodeJS.Signals) => {
    current?.kill();
    const left = restore(applied, files);
    rmSync(scratch, { recursive: true, force: true });
    console.error(
      left.length === 0
        ? `mutate: stopped by ${signal}; restored every mutated file`
        : `mutate: stopped by ${signal}; ${left.join(", ")} changed while its mutant ran, so mutate left it as found`,
    );
    process.exit(1);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const report = await run(mutants, workspace(scratch), applied);
  rmSync(scratch, { recursive: true, force: true });
  print(report);
}
