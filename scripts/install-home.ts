import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { installPlugins } from "./install-plugins.ts";

const repoRoot = dirname(import.meta.dirname);
const usage = "usage: bun run install:home --home <dir>";
const exe = process.platform === "win32" ? ".exe" : "";
const binaries = ["pico", "pico-launcher"];

class Failed extends Error {
  readonly code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code !== "ESRCH";
  }
};

const run = (command: string, args: ReadonlyArray<string>, cwd: string, failed: string) => {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, PICO_BUILD_PARENT: String(process.pid) },
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (result.error !== undefined)
    throw new Failed(
      `could not run ${command}, which install needs on PATH: ${result.error.message}`,
    );
  if (result.status !== 0)
    throw new Failed(`${failed} (${command} exited with code ${result.status})`);
};

// pico-launcher's stage gives its own version check as long.
const versionTimeout = 30_000;

const output = (command: string, args: ReadonlyArray<string>, timeout?: number) => {
  const result = spawnSync(command, args, {
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 1024 ** 3,
    encoding: "utf8",
    timeout,
    killSignal: "SIGKILL",
  });
  if ((result.error as { code?: string } | undefined)?.code === "ETIMEDOUT")
    throw new Failed(
      `${command} ${args.join(" ")} printed no version within ${(timeout ?? 0) / 1000}s; killed it`,
    );
  if (result.error !== undefined)
    throw new Failed(`could not run ${command}: ${result.error.message}`);
  if (result.status !== 0)
    throw new Failed(`${command} ${args.join(" ")} exited with code ${result.status}`);
  return result.stdout;
};

// Cargo prints each binary it builds as a JSON line, wherever CARGO_TARGET_DIR puts it.
const builtBinaries = () => {
  const lines = output("cargo", [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    join(repoRoot, "Cargo.toml"),
    ...binaries.flatMap((name) => ["--bin", name]),
    "--message-format=json-render-diagnostics",
  ]);
  const built = new Map<string, string>();
  for (const line of lines.split("\n")) {
    if (!line.startsWith("{")) continue;
    const message = JSON.parse(line) as { target?: { name?: string }; executable?: string | null };
    if (typeof message.executable === "string" && message.target?.name !== undefined)
      built.set(message.target.name, message.executable);
  }
  return binaries.map((name) => {
    const file = built.get(name);
    if (file === undefined) throw new Failed(`cargo build printed no ${name} binary`);
    return { name, file };
  });
};

// A killed run's leftover whose pid another process took is removed once it is this old.
const leftoverAge = 6 * 60 * 60 * 1000;

const leftovers = (dir: string, pattern: RegExp) => {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const oldest = Effect.runSync(Clock.currentTimeMillis) - leftoverAge;
  for (const name of names) {
    const pid = pattern.exec(name)?.[1];
    if (pid === undefined) continue;
    const path = join(dir, name);
    const time = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (time === undefined || (time >= oldest && alive(Number(pid)))) continue;
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {
      // Windows refuses to delete an executable that still runs; a later run removes it.
    }
  }
};

// Windows refuses to rename over an executable that runs, but lets it be renamed aside.
export const replaced = (
  temp: string,
  target: string,
  retired: string,
  platform: NodeJS.Platform,
) => {
  if (platform === "win32" && existsSync(target)) renameSync(target, retired);
  renameSync(temp, target);
};

// A binary is copied beside its place and renamed over it, so a running pico keeps the file it
// started from and no reader ever sees a half-written one.
const placed = (home: string, built: ReadonlyArray<{ name: string; file: string }>) => {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  leftovers(bin, /^\.install-(\d+)-/u);
  for (const { name, file } of built) {
    const temp = join(bin, `.install-${process.pid}-${name}${exe}`);
    copyFileSync(file, temp);
    replaced(
      temp,
      join(bin, `${name}${exe}`),
      join(bin, `.install-${process.pid}-${name}.old${exe}`),
      process.platform,
    );
    console.log(`installed ${join(bin, `${name}${exe}`)}`);
  }
  return bin;
};

interface LauncherStatus {
  readonly current: string | null;
  readonly running: string | null;
  readonly staged: { readonly version: string } | null;
}

const alreadyAt = (version: string, status: LauncherStatus) => {
  if (version !== status.running && version !== status.current) return undefined;
  const staged = status.staged?.version;
  if (staged === undefined || staged === version) return `pico is already at ${version}`;
  return status.running === staged
    ? `${version} is already current, but pico runs ${staged} on trial`
    : `${version} is already current, but ${staged} is staged, so pico runs ${staged} when it next starts`;
};

export const versionOf = (runtime: string, home: string, timeout = versionTimeout) =>
  output(runtime, ["--home", home, "version"], timeout).trim();

const runtimeStaged = (home: string, launcher: string) => {
  const builds = join(home, "cache", "build");
  leftovers(builds, /^(\d+)$/u);
  const dir = join(builds, String(process.pid));
  mkdirSync(dir, { recursive: true });
  try {
    const runtime = join(dir, `pico-runtime${exe}`);
    run(
      process.execPath,
      [join(repoRoot, "scripts", "build-runtime.ts"), "--outfile", runtime],
      repoRoot,
      "could not build pico-runtime",
    );
    const version = versionOf(runtime, home);
    const status = JSON.parse(output(launcher, ["status", "--home", home])) as LauncherStatus;
    const already = alreadyAt(version, status);
    if (already !== undefined) return console.log(already);
    run(launcher, ["stage", "--home", home, runtime], repoRoot, `could not stage ${version}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const posixWord = (text: string) =>
  /^[\w@%+=:,./-]+$/u.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

// PowerShell reads the typographic single quotes as quotes too.
const powershellWord = (text: string) =>
  /^[\w%+=:,.\\/-]+$/u.test(text) ? text : `'${text.replaceAll(/['\u2018-\u201b]/gu, "$&$&")}'`;

// A path a shell would expand inside double quotes goes in single quotes, apart from the PATH it adds to.
export const hints = (home: string, bin: string, platform: NodeJS.Platform) =>
  platform === "win32"
    ? [
        `Add ${bin} to PATH, for example in your PowerShell profile:`,
        /[$`"\u201c-\u201e]/u.test(bin)
          ? `  $env:Path = ${powershellWord(`${bin};`)} + $env:Path`
          : `  $env:Path = "${bin};$env:Path"`,
        "",
        `Then start pico with: pico --home ${powershellWord(home)} start`,
      ]
    : [
        `Add ${bin} to PATH, for example in ~/.zshrc or ~/.bashrc:`,
        /[$`"\\!]/u.test(bin)
          ? `  export PATH=${posixWord(bin)}:"$PATH"`
          : `  export PATH="${bin}:$PATH"`,
        "",
        `Then start pico with: pico --home ${posixWord(home)} start`,
      ];

const install = async (args: ReadonlyArray<string>) => {
  let home: string | undefined;
  try {
    home = parseArgs({ args: [...args], options: { home: { type: "string" } } }).values.home;
  } catch (error) {
    throw new Failed(`${(error as Error).message}\n${usage}`, 64);
  }
  if (home === undefined || home === "")
    throw new Failed(`Missing required flag: --home\n${usage}`, 64);
  const root = resolve(home);
  const bin = placed(root, builtBinaries());
  try {
    await installPlugins(root);
  } catch (error) {
    throw new Failed(`could not install the plugins: ${(error as Error).message}`);
  }
  runtimeStaged(root, join(bin, `pico-launcher${exe}`));
  console.log(["", ...hints(root, bin, process.platform)].join("\n"));
};

if (import.meta.main) {
  try {
    await install(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Failed)) throw error;
    console.error(`install-home: ${error.message}`);
    process.exit(error.code);
  }
}
