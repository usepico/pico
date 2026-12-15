import { Database, SQLiteError } from "bun:sqlite";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildPlugin } from "./build-plugin.ts";

const repoRoot = dirname(import.meta.dirname);
const usage = "usage: bun scripts/install-plugins.ts --home <dir>";

const manifest = (file: string): { readonly name?: unknown } =>
  JSON.parse(readFileSync(file, "utf8"));

const packages = (root: string) =>
  readdirSync(join(root, "plugins"), { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && existsSync(join(root, "plugins", entry.name, "package.json")),
    )
    .map((entry) => join(root, "plugins", entry.name))
    .toSorted();

const pluginsJson = (file: string): Readonly<Record<string, string>> => {
  if (!existsSync(file)) return {};
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !Object.values(value).every((version) => typeof version === "string")
  )
    throw new Error(`${file} does not map each plugin package to a version directory`);
  return value as Readonly<Record<string, string>>;
};

const previousJson = (file: string): Readonly<Record<string, readonly string[]>> => {
  if (!existsSync(file)) return {};
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !Object.values(value).every(
      (versions) =>
        Array.isArray(versions) && versions.every((version) => typeof version === "string"),
    )
  )
    throw new Error(`${file} does not map each plugin package to a list of version directories`);
  return value as Readonly<Record<string, readonly string[]>>;
};

// Runs install while it holds <home>/state/plugins.lock, so installs into one home run one at a time.
// The lock is SQLite's, an OS file lock that ends with the process holding it.
const locked = async <A>(home: string, install: () => Promise<A>): Promise<A> => {
  mkdirSync(join(home, "state"), { recursive: true });
  const database = new Database(join(home, "state", "plugins.lock"), { create: true });
  try {
    database.run("PRAGMA busy_timeout = 0");
    database.run("PRAGMA locking_mode = EXCLUSIVE");
    for (;;) {
      try {
        database.run("BEGIN EXCLUSIVE");
        database.run("COMMIT");
        break;
      } catch (error) {
        if (!(error instanceof SQLiteError && error.code === "SQLITE_BUSY")) throw error;
        await Bun.sleep(50);
      }
    }
    return await install();
  } finally {
    database.close();
  }
};

const written = (file: string, value: object) => {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
};

// Hard-links each file of an installed version to an identical one another version holds, so the
// addon several plugins or versions carry takes its space once. It runs under the lock, so a
// state/plugins.link there is one an interrupted install left.
const linked = (home: string) => {
  const temp = join(home, "state", "plugins.link");
  rmSync(temp, { force: true });
  if (!existsSync(join(home, "plugins"))) return;
  const byKind = new Map<string, Map<number, [string, ...string[]]>>();
  for (const path of new Bun.Glob("**/*").scanSync(join(home, "plugins"))) {
    const file = join(home, "plugins", path);
    const { size, mode, ino } = statSync(file);
    const key = `${size} ${mode}`;
    const byIno = byKind.get(key) ?? new Map<number, [string, ...string[]]>();
    const names = byIno.get(ino);
    if (names === undefined) byIno.set(ino, [file]);
    else names.push(file);
    byKind.set(key, byIno);
  }
  for (const byIno of byKind.values()) {
    if (byIno.size < 2) continue;
    const byHash = new Map<string, string>();
    for (const names of byIno.values()) {
      const hash = new Bun.CryptoHasher("sha256").update(readFileSync(names[0])).digest("hex");
      const twin = byHash.get(hash);
      if (twin === undefined) byHash.set(hash, names[0]);
      else
        for (const file of names) {
          linkSync(twin, temp);
          renameSync(temp, file);
        }
    }
  }
};

// Builds every package under the checkout's plugins/ into <home>/plugins/<package>/<version>/ and
// points state/plugins.json at the versions it built, keeping the entries of packages it did not
// build. Of each package it builds, the versions that stay are the one plugins.json names, the one it
// named before its last change, and the one the daemon last loaded, which it records in
// state/plugins-loaded.json.
export const installPlugins = (home: string, root = repoRoot) =>
  locked(home, () => installed(home, root));

const installed = async (home: string, root: string) => {
  const file = join(home, "state", "plugins.json");
  const previousFile = join(home, "state", "plugins-previous.json");
  const before = pluginsJson(file);
  const loaded = pluginsJson(join(home, "state", "plugins-loaded.json"));
  const builds = await Promise.allSettled(
    packages(root).map(async (dir) => {
      const { name } = manifest(join(dir, "package.json"));
      if (typeof name !== "string") throw new Error(`${dir}/package.json has no name`);
      return { name, version: (await buildPlugin(dir, join(home, "plugins", name))).version };
    }),
  );
  const built = builds.flatMap((build) => (build.status === "fulfilled" ? [build.value] : []));
  const failed = builds.find((build) => build.status === "rejected");
  if (failed !== undefined) throw failed.reason;
  const changed = built.filter(({ name, version }) => before[name] !== version);
  const after = {
    ...before,
    ...Object.fromEntries(built.map(({ name, version }) => [name, version])),
  };
  // state/plugins-previous.json holds the last two versions plugins.json named before a change, newest
  // first, and is written before plugins.json. An install stopped between the two writes leaves the
  // version plugins.json still names at its head, so the previous version is the first that is not
  // the current one.
  const recorded = previousJson(previousFile);
  const previous = {
    ...recorded,
    ...Object.fromEntries(
      changed.flatMap(({ name }) => {
        const was = before[name];
        return was === undefined
          ? []
          : [[name, [...new Set([was, ...(recorded[name] ?? [])])].slice(0, 2)]];
      }),
    ),
  };
  if (changed.length > 0) {
    written(previousFile, previous);
    written(file, after);
  }
  // No other install builds while this one holds the lock, so a .build- directory is one an
  // interrupted build left. Cleanup runs on every install, so one interrupted after it wrote
  // plugins.json finishes when the next one runs.
  for (const { name } of built) {
    const kept = new Set([
      after[name],
      previous[name]?.find((version) => version !== after[name]),
      loaded[name],
    ]);
    const dir = join(home, "plugins", name);
    for (const old of readdirSync(dir))
      if (old.startsWith(".build-") || (!old.startsWith(".") && !kept.has(old)))
        rmSync(join(dir, old), { recursive: true, force: true });
  }
  linked(home);
  for (const { name, version } of changed)
    console.log(
      before[name] === undefined
        ? `installed ${name} ${version}`
        : `installed ${name} ${version} (was ${before[name]})`,
    );
  return changed;
};

if (import.meta.main) {
  const { values } = parseArgs({ options: { home: { type: "string" } } });
  if (values.home === undefined || values.home === "") {
    console.error(usage);
    process.exit(64);
  }
  try {
    await installPlugins(resolve(values.home));
  } catch (error) {
    console.error(`install-plugins: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
