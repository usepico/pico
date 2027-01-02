import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { replaced } from "./install-home.ts";
import { releaseVersion } from "./release/version.ts";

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
// rustup keep their own homes. The cargo build has a target directory of its own.
const installEnv = (root: string) => ({
  ...process.env,
  HOME: root,
  CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
  RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"),
  CARGO_TARGET_DIR: join(repo, "target", "install-test"),
});

const install = (root: string, args: ReadonlyArray<string>) => {
  const run = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    env: installEnv(root),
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

// git leaves the ignored node_modules of a deleted plugin behind, a directory with no package.json.
const firstParty = readdirSync(join(repo, "plugins"))
  .filter((dir) => existsSync(join(repo, "plugins", dir, "package.json")))
  .map(
    (dir): string =>
      JSON.parse(readFileSync(join(repo, "plugins", dir, "package.json"), "utf8")).name,
  )
  .toSorted();

const offByDefault = ["@usepico/hold-runs", "@usepico/relay", "@usepico/restricted-ui"];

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

  it("installs usepico and pico-launcher into the home's bin and a release of this checkout as current, with no plugin outside it, prints how to add bin to PATH and starts nothing, and pico then starts with every plugin on but pico/relay, pico/hold-runs and pico/restricted-ui, which are off by default; run again while pico runs, it replaces the binaries by renaming new files over them, keeps pico running, keeps the version and removes a killed run's leftovers and any older than six hours, but not a running one's or one it may not delete", () => {
    const root = tempRoot();
    const home = join(root, "home");
    const bin = join(home, "bin");
    const version = releaseVersion(repo);
    const first = install(root, ["--home", "home"]);
    expect(first.stderr).not.toMatch(/install-home:/u);
    expect(first.code).toBe(0);
    expect(readdirSync(bin).toSorted()).toEqual(["pico-launcher", "usepico"]);
    expect(first.stdout).toContain(`installed ${version} as current\n`);
    expect(readdirSync(home).toSorted()).toEqual(["bin", "cache", "state", "versions"]);
    expect(readdirSync(join(home, "versions"))).toEqual([version]);
    expect(first.stdout).toContain(
      `\nAdd ${bin} to PATH, for example in ~/.zshrc or ~/.bashrc:\n  export PATH="${bin}:$PATH"\n`,
    );
    expect(statusOf(home)).toMatchObject({ current: version, staged: null, launcher: null });
    expect(startupFiles.filter((file) => existsSync(join(root, file)))).toEqual([]);
    expect(readdirSync(join(home, "cache", "build"))).toEqual([]);

    const started = spawnSync(join(bin, "usepico"), ["--home", home, "start"], {
      encoding: "utf8",
    });
    expect(started.status).toBe(0);
    const running = statusOf(home);
    cleanups.push(() => {
      const launcher = statusOf(home).launcher;
      if (launcher !== null) process.kill(launcher.pid, "SIGKILL");
      if (launcher?.daemon != null && isAlive(launcher.daemon.pid))
        process.kill(launcher.daemon.pid, "SIGKILL");
    });
    expect(running).toMatchObject({ running: version });
    const report = readFileSync(join(home, "logs", "launcher.log"), "utf8");
    for (const name of ["@usepico/daemon", ...firstParty]) {
      const status = offByDefault.includes(name) ? "off  off by default" : "on";
      expect(report).toMatch(new RegExp(`^${RegExp.escape(name)} +\\S+ +${status}$`, "mu"));
    }

    const dead = deadPid();
    writeFileSync(join(bin, `.install-${dead}-usepico`), "half a binary");
    mkdirSync(join(home, "cache", "build", String(dead)));
    writeFileSync(join(home, "cache", "build", String(dead), "release"), "half a build");
    const other = spawnSync("sh", ["-c", "sleep 900 >/dev/null 2>&1 & echo $!"], {
      encoding: "utf8",
    });
    const live = Number(other.stdout.trim());
    expect(isAlive(live)).toBe(true);
    cleanups.push(() => process.kill(live, "SIGKILL"));
    writeFileSync(join(bin, `.install-${live}-usepico`), "another install's copy");
    mkdirSync(join(home, "cache", "build", String(live)));
    // This test's own pid is alive, so only their age marks these as a killed run's leftovers.
    const old = statSync(join(bin, "usepico")).mtimeMs / 1000 - 7 * 60 * 60;
    writeFileSync(join(bin, `.install-${process.pid}-pico-launcher`), "an old copy");
    utimesSync(join(bin, `.install-${process.pid}-pico-launcher`), old, old);
    mkdirSync(join(home, "cache", "build", String(process.pid)));
    utimesSync(join(home, "cache", "build", String(process.pid)), old, old);
    // A leftover this user may not delete, like an executable that still runs on Windows.
    const stuck = join(bin, `.install-${dead}-pico-launcher.old`);
    mkdirSync(join(stuck, "locked"), { recursive: true });
    writeFileSync(join(stuck, "locked", "pico-launcher"), "a retired binary");
    chmodSync(join(stuck, "locked"), 0o500);
    cleanups.push(() => chmodSync(join(stuck, "locked"), 0o700));
    const inodes = ["usepico", "pico-launcher"].map((name) => statSync(join(bin, name)).ino);
    const again = install(root, ["--home", home]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(`pico is already at ${version}\n`);
    expect(readdirSync(bin).toSorted()).toEqual([
      `.install-${dead}-pico-launcher.old`,
      `.install-${live}-usepico`,
      "pico-launcher",
      "usepico",
    ]);
    for (const [index, name] of ["usepico", "pico-launcher"].entries())
      expect(statSync(join(bin, name)).ino).not.toBe(inodes[index]);
    expect(readdirSync(join(home, "cache", "build"))).toEqual([String(live)]);
    const after = statusOf(home);
    expect(after).toEqual(running);
    expect(isAlive(running.launcher?.pid ?? 0)).toBe(true);
    expect(isAlive(running.launcher?.daemon?.pid ?? 0)).toBe(true);
  }, 600_000);

  it("run again while another version is staged, says this checkout's version is already current and that pico runs the staged one when it next starts, and leaves it staged", () => {
    const root = tempRoot();
    const home = join(root, "home");
    const version = releaseVersion(repo);
    expect(install(root, ["--home", home]).code).toBe(0);
    const other = join(root, "other");
    mkdirSync(other);
    writeFileSync(
      join(other, "pico-runtime"),
      '#!/bin/sh\nfor arg; do [ "$arg" = version ] && echo other && exit 0; done\nexit 1\n',
    );
    chmodSync(join(other, "pico-runtime"), 0o755);
    const staged = spawnSync(join(home, "bin", "pico-launcher"), ["stage", "--home", home, other], {
      encoding: "utf8",
    });
    expect(staged.status).toBe(0);
    const again = install(root, ["--home", home]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(
      `${version} is already current, but other is staged, so pico runs other when it next starts\n`,
    );
    expect(statusOf(home)).toMatchObject({ current: version, staged: { version: "other" } });
  }, 600_000);

  it("killed during its build, it stages nothing and the next install removes its build directory; the lines it prints keep a home with a space and a $ whole in a shell", async () => {
    const root = tempRoot();
    const home = join(root, "a $HOME b");
    const builds = join(home, "cache", "build");
    const killed = spawn(process.execPath, [script, "--home", home], {
      cwd: root,
      env: installEnv(root),
      stdio: "ignore",
    });
    const exited = new Promise((resolve) => killed.once("exit", resolve));
    cleanups.push(() => {
      if (killed.exitCode === null && killed.signalCode === null) killed.kill("SIGKILL");
    });
    const release = join(builds, String(killed.pid), "release");
    while (!existsSync(join(builds, String(killed.pid)))) {
      expect(killed.exitCode).toBeNull();
      await sleep(5);
    }
    killed.kill("SIGKILL");
    await exited;
    // Whether its build had started, stopped on its own or ran to the end depends on timing; once the
    // install is gone, none starts, and the test waits for one that did to end.
    const builders = () =>
      spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
        .stdout.split("\n")
        .filter((line) => line.includes(release))
        .map((line) => Number.parseInt(line, 10));
    cleanups.push(() => {
      for (const pid of builders()) if (isAlive(pid)) process.kill(pid, "SIGKILL");
    });
    while (builders().length > 0) await sleep(50);
    expect(statusOf(home)).toMatchObject({ current: null, staged: null });

    const next = install(root, ["--home", home]);
    expect(next.stderr).not.toMatch(/install-home:/u);
    expect(next.code).toBe(0);
    expect(readdirSync(builds)).toEqual([]);
    expect(readdirSync(join(home, "bin")).toSorted()).toEqual(["pico-launcher", "usepico"]);

    const lines = next.stdout.split("\n");
    const exported = lines[lines.findIndex((line) => line.startsWith("Add ")) + 1] ?? "";
    const start = (lines.find((line) => line.startsWith("Then start pico with: ")) ?? "").slice(
      "Then start pico with: ".length,
    );
    const shell = spawnSync(
      "sh",
      ["-c", `${exported}\nprintf '%s\\n' "\${PATH%%:*}"\nset -- ${start}\nprintf '%s\\n' "$@"`],
      { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: "/nowhere" } },
    );
    expect(shell.stdout.split("\n")).toEqual([
      join(home, "bin"),
      "usepico",
      "--home",
      home,
      "start",
      "",
    ]);
  }, 600_000);
});

describe("install:home files", () => {
  it("on Windows renames the binary in place aside before renaming the new one over it, and elsewhere renames over it", () => {
    for (const [platform, left] of [
      ["win32", ["old", "pico"]],
      ["darwin", ["pico"]],
    ] as const) {
      const root = tempRoot();
      writeFileSync(join(root, "pico"), "running");
      writeFileSync(join(root, "new"), "new");
      replaced(join(root, "new"), join(root, "pico"), join(root, "old"), platform);
      expect({ platform, left: readdirSync(root).toSorted() }).toEqual({ platform, left });
      expect(readFileSync(join(root, "pico"), "utf8")).toBe("new");
      if (platform === "win32") expect(readFileSync(join(root, "old"), "utf8")).toBe("running");
    }
    const fresh = tempRoot();
    writeFileSync(join(fresh, "new"), "new");
    replaced(join(fresh, "new"), join(fresh, "pico"), join(fresh, "old"), "win32");
    expect(readdirSync(fresh)).toEqual(["pico"]);
  });
});
