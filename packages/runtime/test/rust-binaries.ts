// @effect-diagnostics nodeBuiltinImport:off
import { Database } from "bun:sqlite";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

export interface Built {
  readonly pico: string;
  readonly launcher: string;
}

type Sources = ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }>;

const cacheDir = () => {
  const dir = `${tmpdir()}/pico-test-binaries-${process.getuid?.()}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o700)
    throw new Error(
      `bad ownership or modes for directory ${dir}: it must be a directory only this user can use`,
    );
  return dir;
};

const sourcesOf = (checkout: string): Sources =>
  ["Cargo.toml", "Cargo.lock", ...new Bun.Glob("packages/launcher/**/*").scanSync(checkout)]
    .toSorted()
    .map((path) => ({ path, bytes: readFileSync(`${checkout}/${path}`) }));

const keyOf = (sources: Sources, cache: string) => {
  const hash = new Bun.CryptoHasher("sha256");
  for (const { path, bytes } of sources) hash.update(`${path}\0${bytes.length}\0`).update(bytes);
  hash.update(Bun.spawnSync(["rustc", "-vV"], { cwd: cache }).stdout);
  for (const [name, value] of Object.entries(Bun.env).toSorted(([a], [b]) => (a < b ? -1 : 1)))
    if (/^(CARGO|RUST)/u.test(name)) hash.update(`${name}=${value}\0`);
  return hash.digest("hex");
};

const cargoBuild = (dir: string) => {
  const build = Bun.spawnSync(
    [
      "cargo",
      "build",
      "--locked",
      "--bin",
      "pico",
      "--bin",
      "pico-launcher",
      "--target-dir",
      "target",
      "--message-format=json-render-diagnostics",
    ],
    { cwd: dir, stderr: "inherit", timeout: 600_000 },
  );
  if (build.exitCode !== 0)
    throw new Error(`cargo build exited ${build.exitCode ?? build.signalCode}`);
  const executables = new Map(
    build.stdout
      .toString()
      .split("\n")
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as { target?: { name?: string }; executable?: string })
      .flatMap(({ target, executable }) =>
        typeof executable === "string" ? [[target?.name, executable] as const] : [],
      ),
  );
  const pico = executables.get("pico");
  const launcher = executables.get("pico-launcher");
  if (pico === undefined || launcher === undefined) throw new Error("cargo built no pico");
  return { pico, launcher };
};

const compile = (sources: Sources, cache: string, binaries: Built) => {
  const dir = mkdtempSync(`${cache}/build-`);
  try {
    for (const { path, bytes } of sources) {
      mkdirSync(dirname(`${dir}/${path}`), { recursive: true });
      writeFileSync(`${dir}/${path}`, bytes);
    }
    const made = cargoBuild(dir);
    renameSync(made.pico, binaries.pico);
    renameSync(made.launcher, binaries.launcher);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const builtFrom = (checkout: string): Built => {
  const cache = cacheDir();
  const sources = sourcesOf(checkout);
  const entry = `${cache}/${keyOf(sources, cache)}`;
  mkdirSync(entry, { recursive: true });
  const binaries = { pico: `${entry}/pico`, launcher: `${entry}/pico-launcher` };
  const lock = new Database(`${entry}/lock.sqlite`);
  try {
    lock.run("PRAGMA busy_timeout = 600000");
    lock.run("BEGIN EXCLUSIVE");
    // Cargo replaces both binaries even when it finds them fresh, so a hit never runs it.
    if (!existsSync(binaries.pico) || !existsSync(binaries.launcher))
      compile(sources, cache, binaries);
    return binaries;
  } finally {
    lock.close();
  }
};
