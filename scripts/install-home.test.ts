import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runtimeVersion } from "./build-runtime.ts";

const repo = join(import.meta.dirname, "..");
const script = join(import.meta.dirname, "install-home.ts");
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const tempRoot = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "install-home-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
};

// HOME is the test's own directory, so a shell rc file the script wrote would show up there; cargo and
// rustup keep their own homes. The cargo build has a target directory of its own, like the lifecycle
// tests'.
const install = (root: string, args: ReadonlyArray<string>) => {
  const run = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    env: {
      ...process.env,
      HOME: root,
      CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
      RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"),
      CARGO_TARGET_DIR: join(repo, "target", "install-test"),
    },
    encoding: "utf8",
    timeout: 600_000,
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
};

interface Status {
  readonly current: string | null;
  readonly staged: unknown;
  readonly running: string | null;
  readonly launcher: {
    readonly pid: number;
    readonly daemon: { readonly pid: number } | null;
  } | null;
}

const statusOf = (home: string): Status =>
  JSON.parse(
    spawnSync(join(home, "bin", "pico-launcher"), ["status", "--home", home], {
      encoding: "utf8",
    }).stdout,
  );

// Where a shell, launchd or systemd would read something that starts pico at login.
const startupFiles = [
  ".zshrc",
  ".zprofile",
  ".bashrc",
  ".bash_profile",
  ".profile",
  ".config/fish",
  ".config/systemd",
  "Library/LaunchAgents",
];

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const deadPid = () => {
  const done = spawnSync("sh", ["-c", "echo $$"], { encoding: "utf8" });
  return Number(done.stdout.trim());
};

describe("install:home", () => {
  it("exits 64 naming --home when it is missing or empty, and makes no home", () => {
    const root = tempRoot();
    for (const args of [[], ["--home", ""], ["--home"], ["home"]]) {
      const run = install(root, args);
      expect({ args, code: run.code, stdout: run.stdout }).toEqual({ args, code: 64, stdout: "" });
      expect(run.stderr).toMatch(/^install-home: .+\nusage: bun run install:home --home <dir>\n$/u);
    }
    expect(install(root, []).stderr).toMatch(/^install-home: Missing required flag: --home\n/u);
    expect(existsSync(join(root, "home"))).toBe(false);
  });

  it("installs pico and pico-launcher into the home's bin and this checkout's build as current, prints how to add bin to PATH and starts nothing; run again while pico runs, it replaces the binaries by renaming new files over them, keeps pico running, keeps the version and removes a killed run's leftovers but not a running one's", () => {
    const root = tempRoot();
    const home = join(root, "home");
    const bin = join(home, "bin");
    const version = runtimeVersion(repo);
    const first = install(root, ["--home", "home"]);
    expect(first.stderr).not.toMatch(/install-home:/u);
    expect(first.code).toBe(0);
    expect(readdirSync(bin).toSorted()).toEqual(["pico", "pico-launcher"]);
    expect(first.stdout).toContain(`installed ${version} as current\n`);
    expect(first.stdout).toContain(
      `\nAdd ${bin} to PATH, for example in ~/.zshrc or ~/.bashrc:\n  export PATH="${bin}:$PATH"\n`,
    );
    expect(statusOf(home)).toMatchObject({ current: version, staged: null, launcher: null });
    expect(startupFiles.filter((file) => existsSync(join(root, file)))).toEqual([]);
    expect(readdirSync(join(home, "cache", "build"))).toEqual([]);

    const started = spawnSync(join(bin, "pico"), ["--home", home, "start"], { encoding: "utf8" });
    expect(started.status).toBe(0);
    const running = statusOf(home);
    cleanups.push(() => {
      const launcher = statusOf(home).launcher;
      if (launcher !== null) process.kill(launcher.pid, "SIGKILL");
      if (launcher?.daemon != null && isAlive(launcher.daemon.pid))
        process.kill(launcher.daemon.pid, "SIGKILL");
    });
    expect(running).toMatchObject({ running: version });

    const dead = deadPid();
    writeFileSync(join(bin, `.install-${dead}-pico`), "half a binary");
    mkdirSync(join(home, "cache", "build", String(dead)));
    writeFileSync(join(home, "cache", "build", String(dead), "pico-runtime"), "half a build");
    const other = spawnSync("sh", ["-c", "sleep 60 >/dev/null 2>&1 & echo $!"], {
      encoding: "utf8",
    });
    const live = Number(other.stdout.trim());
    expect(isAlive(live)).toBe(true);
    cleanups.push(() => process.kill(live, "SIGKILL"));
    writeFileSync(join(bin, `.install-${live}-pico`), "another install's copy");
    mkdirSync(join(home, "cache", "build", String(live)));
    const inodes = ["pico", "pico-launcher"].map((name) => statSync(join(bin, name)).ino);
    const again = install(root, ["--home", home]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(`pico is already at ${version}\n`);
    expect(readdirSync(bin).toSorted()).toEqual([`.install-${live}-pico`, "pico", "pico-launcher"]);
    for (const [index, name] of ["pico", "pico-launcher"].entries())
      expect(statSync(join(bin, name)).ino).not.toBe(inodes[index]);
    expect(readdirSync(join(home, "cache", "build"))).toEqual([String(live)]);
    const after = statusOf(home);
    expect(after).toEqual(running);
    expect(isAlive(running.launcher?.pid ?? 0)).toBe(true);
    expect(isAlive(running.launcher?.daemon?.pid ?? 0)).toBe(true);
  }, 600_000);
});
