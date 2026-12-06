import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Catcher, typecheckVerdict, type Verdict, vitestVerdict } from "./mutate-catchers.ts";
import { catalogGlobs, type Change, gate, gatedExitCode, renderGated } from "./mutate-changed.ts";
import {
  type Applied,
  check,
  decodeCatalog,
  exitCode,
  type Mutant,
  render,
  restore,
  run,
  type Workspace,
} from "./mutate-runner.ts";
import { parseShard, shardOf } from "./mutate-shard.ts";

const root = dirname(import.meta.dirname);
const usage =
  "usage: bun run mutate [area...] [--only <id>] [--check], bun run mutate --shard <index>/<count>, or bun run mutate --changed <base>";

const areaOf = (file: string): string => {
  const [top, dir = file] = file.split("/");
  return top === "scripts" ? "scripts" : top === "plugins" ? `plugin-${dir}` : dir;
};

const sharedArea = (files: ReadonlyArray<string>): string | undefined => {
  for (const [area, ofArea] of Map.groupBy(files, areaOf)) {
    const dirs = [...new Set(ofArea.map(dirname))];
    if (dirs.length > 1)
      return `mutate: the catalogs in ${dirs.join(" and ")} share the area ${area}; rename one package directory so each area names one package`;
  }
  return undefined;
};

interface Catalog {
  readonly file: string;
  readonly area: string;
  readonly entries: unknown;
  readonly mutants: ReadonlyArray<Mutant>;
}

const loadCatalogs = async (): Promise<ReadonlyArray<Catalog>> => {
  const files = catalogGlobs
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })])
    .toSorted();
  const shared = sharedArea(files);
  if (shared !== undefined) {
    console.error(shared);
    process.exit(2);
  }
  const catalogs: Catalog[] = [];
  for (const file of files) {
    const area = areaOf(file);
    const module: { readonly default?: unknown } = await import(join(root, file));
    try {
      catalogs.push({
        file,
        area,
        entries: module.default,
        mutants: decodeCatalog(area, module.default),
      });
    } catch (error) {
      console.error(`mutate: ${file} is not a mutant catalog: ${String(error)}`);
      process.exit(2);
    }
  }
  return catalogs;
};

const git = (...args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", ...args], { cwd: root });
  if (result.exitCode === 0) return result.stdout.toString();
  console.error(`mutate: git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
  return process.exit(2);
};

const changeSince = async (base: string): Promise<Change> => {
  const catalogs = await loadCatalogs();
  const since = git("merge-base", base, "HEAD").trim();
  const nameStatus = git("diff", "-z", "--name-status", "-M", since, "HEAD");
  const atBase = new Set(git("ls-tree", "-r", "-z", "--name-only", since).split("\0"));
  const texts = catalogs.map(({ file }) =>
    atBase.has(file) ? git("show", `${since}:${file}`) : undefined,
  );
  const dir = mkdtempSync(join(tmpdir(), "pico-mutate-base-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const defaultExport = async (text: string | undefined, index: number): Promise<unknown> => {
    if (text === undefined) return undefined;
    const copy = join(dir, `${index}.ts`);
    writeFileSync(copy, text);
    const module: { readonly default?: unknown } = await import(copy);
    return module.default;
  };
  const bases = await Promise.all(texts.map(defaultExport));
  return {
    base,
    nameStatus,
    patch: (from, to) =>
      git(
        "diff",
        "-U0",
        "--text",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        `${since}:${from}`,
        `HEAD:${to}`,
      ),
    read: (path) => git("cat-file", "blob", `HEAD:${path}`),
    catalogs: catalogs.map(({ area, entries }, index) => ({
      area,
      head: entries,
      base: bases[index],
    })),
  };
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

const mutating = async <T>(
  work: (space: Workspace, applied: Applied) => Promise<T>,
): Promise<T> => {
  const scratch = mkdtempSync(join(tmpdir(), "pico-mutate-"));
  process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
  const applied: Applied = new Map();
  const stop = (signal: NodeJS.Signals) => {
    current?.kill();
    const left = restore(applied, files);
    console.error(
      left.length === 0
        ? `mutate: stopped by ${signal}; restored every mutated file`
        : `mutate: stopped by ${signal}; ${left.join("; ")}`,
    );
    process.exit(1);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  return await work(workspace(scratch), applied);
};

const print = (lines: ReadonlyArray<string>, code: 0 | 1): never => {
  for (const line of lines) (code === 0 ? console.log : console.error)(line);
  return process.exit(code);
};

if (import.meta.main) {
  const args = process.argv.slice(2);
  const options = {
    areas: [] as string[],
    only: undefined as string | undefined,
    check: false,
    changed: undefined as string | undefined,
    shard: undefined as string | undefined,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--check") options.check = true;
    else if (arg === "--only" && args[i + 1] !== undefined) options.only = args[++i];
    else if (arg === "--changed" && args[i + 1] !== undefined) options.changed = args[++i];
    else if (arg === "--shard" && args[i + 1] !== undefined) options.shard = args[++i];
    else if (arg.startsWith("-")) {
      console.error(usage);
      process.exit(2);
    } else options.areas.push(arg);
  }
  const { changed } = options;
  const modes = [
    options.areas.length > 0 || options.only !== undefined || options.check,
    changed !== undefined,
    options.shard !== undefined,
  ];
  if (modes.filter(Boolean).length > 1) {
    console.error(usage);
    process.exit(2);
  }
  if (changed !== undefined) {
    const gated = await mutating((space, applied) =>
      gate(() => changeSince(changed), space, applied),
    );
    print(renderGated(gated), gatedExitCode(gated));
  }
  const shard = options.shard === undefined ? undefined : parseShard(options.shard);
  if (options.shard !== undefined && shard === undefined) {
    console.error(
      `mutate: --shard takes <index>/<count> with 1 <= index <= count, such as 1/3; got ${options.shard}`,
    );
    process.exit(2);
  }
  const catalogs = await loadCatalogs();
  const areas = new Set(catalogs.map(({ area }) => area));
  const unknown = options.areas.filter((area) => !areas.has(area));
  if (unknown.length > 0) {
    console.error(`mutate: no catalog for ${unknown.join(", ")}; areas: ${[...areas].join(", ")}`);
    process.exit(2);
  }
  const selected = catalogs
    .filter(({ area }) => options.areas.length === 0 || options.areas.includes(area))
    .flatMap((catalog) => catalog.mutants)
    .filter((mutant) => options.only === undefined || mutant.id === options.only);
  const mutants = shard === undefined ? selected : shardOf(selected, shard);
  if (mutants.length === 0 && shard !== undefined)
    print([`shard ${options.shard} holds no mutant`], 0);
  if (mutants.length === 0) {
    console.error(
      `mutate: no mutant ${options.only === undefined ? "selected" : `has the id ${options.only}`}`,
    );
    process.exit(2);
  }
  if (options.check) {
    const report = check(mutants, files);
    print(render(report), exitCode(report));
  }
  const report = await mutating((space, applied) => run(mutants, space, applied));
  print(render(report), exitCode(report));
}
