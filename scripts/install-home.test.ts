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
import { runtimeVersion } from "./build-runtime.ts";
import { hints, replaced, versionOf } from "./install-home.ts";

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

const firstParty = readdirSync(join(repo, "plugins"))
  .map(
    (dir): string =>
      JSON.parse(readFileSync(join(repo, "plugins", dir, "package.json"), "utf8")).name,
  )
  .toSorted();

const childrenOf = (pid: number) =>
  spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" })
    .stdout.split("\n")
    .filter((line) => line !== "")
    .map(Number);

const isRuntimeBuild = (pid: number) =>
  spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout.includes(
    join("scripts", "build-runtime.ts"),
  );

// The runtime build takes a fraction of a second, so under load it can finish, or start writing into
// its build directory, before the test stops it. Such an attempt shows nothing about a killed install
// and returns undefined after it kills what it started.
const stoppedBuild = async () => {
  const root = tempRoot();
  const home = join(root, "a $HOME b");
  const killed = spawn(process.execPath, [script, "--home", home], {
    cwd: root,
    env: installEnv(root),
    stdio: "ignore",
  });
  const exited = new Promise((resolve) => killed.once("exit", resolve));
  const running = () => killed.exitCode === null && killed.signalCode === null;
  cleanups.push(() => {
    if (running()) killed.kill("SIGKILL");
  });
  const pid = killed.pid ?? 0;
  const dir = join(home, "cache", "build", String(pid));
  let builder: number | undefined;
  while (builder === undefined && running()) {
    await sleep(10);
    if (existsSync(dir)) builder = childrenOf(pid).find(isRuntimeBuild);
  }
  const lost = async () => {
    if (running()) killed.kill("SIGKILL");
    await exited;
    if (builder !== undefined && isAlive(builder)) process.kill(builder, "SIGKILL");
    return undefined;
  };
  if (builder === undefined) return lost();
  const stopped = builder;
  cleanups.push(() => {
    if (isAlive(stopped)) process.kill(stopped, "SIGKILL");
  });
  try {
    process.kill(builder, "SIGSTOP");
  } catch {
    return lost();
  }
  if (!isRuntimeBuild(builder) || !existsSync(dir) || readdirSync(dir).length > 0) return lost();
  return { root, home, killed, exited, pid, builder };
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

  it("installs pico and pico-launcher into the home's bin, this checkout's plugins into its plugins/ and state/plugins.json, and this checkout's build as current, prints how to add bin to PATH and starts nothing, and pico then starts with every plugin on; run again while pico runs, it replaces the binaries by renaming new files over them, installs no plugin again, keeps pico running, keeps the version and removes a killed run's leftovers and any older than six hours, but not a running one's or one it may not delete", () => {
    const root = tempRoot();
    const home = join(root, "home");
    const bin = join(home, "bin");
    const version = runtimeVersion(repo);
    const first = install(root, ["--home", "home"]);
    expect(first.stderr).not.toMatch(/install-home:/u);
    expect(first.code).toBe(0);
    expect(readdirSync(bin).toSorted()).toEqual(["pico", "pico-launcher"]);
    expect(first.stdout).toContain(`installed ${version} as current\n`);
    const plugins = JSON.parse(readFileSync(join(home, "state", "plugins.json"), "utf8"));
    expect(Object.keys(plugins).toSorted()).toEqual(firstParty);
    for (const name of firstParty) {
      expect(first.stdout).toContain(`installed ${name} ${plugins[name]}\n`);
      expect(readdirSync(join(home, "plugins", name))).toEqual([plugins[name]]);
    }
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
    const report = readFileSync(join(home, "logs", "launcher.log"), "utf8");
    for (const name of ["@pico/daemon", ...firstParty])
      expect(report).toMatch(new RegExp(`^${RegExp.escape(name)} +\\S+ +on$`, "mu"));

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
    // This test's own pid is alive, so only their age marks these as a killed run's leftovers.
    const old = statSync(join(bin, "pico")).mtimeMs / 1000 - 7 * 60 * 60;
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
    const inodes = ["pico", "pico-launcher"].map((name) => statSync(join(bin, name)).ino);
    const again = install(root, ["--home", home]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(`pico is already at ${version}\n`);
    expect(again.stdout).not.toContain("installed @");
    expect(readdirSync(bin).toSorted()).toEqual([
      `.install-${dead}-pico-launcher.old`,
      `.install-${live}-pico`,
      "pico",
      "pico-launcher",
    ]);
    for (const [index, name] of ["pico", "pico-launcher"].entries())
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
    const version = runtimeVersion(repo);
    expect(install(root, ["--home", home]).code).toBe(0);
    const other = join(root, "other");
    writeFileSync(
      other,
      '#!/bin/sh\nfor arg; do [ "$arg" = version ] && echo other && exit 0; done\nexit 1\n',
    );
    chmodSync(other, 0o755);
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

  it("killed during its build, its build stops before writing the runtime and the next install removes the build directory; the lines it prints keep a home with a space and a $ whole in a shell", async () => {
    let attempt: Awaited<ReturnType<typeof stoppedBuild>>;
    for (let tries = 0; attempt === undefined && tries < 5; tries++) attempt = await stoppedBuild();
    if (attempt === undefined)
      throw new Error(
        "in 5 attempts the runtime build finished or wrote into its build directory before the test could stop it",
      );
    const { root, home, killed, exited, pid, builder } = attempt;
    const builds = join(home, "cache", "build");
    // The stopped build stays stopped until its caller is gone and the interval at which it checks has
    // passed.
    killed.kill("SIGKILL");
    await exited;
    await sleep(500);
    process.kill(builder, "SIGCONT");
    while (isAlive(builder)) await sleep(50);
    expect(readdirSync(builds)).toEqual([String(pid)]);
    expect(readdirSync(join(builds, String(pid)))).toEqual([]);

    const next = install(root, ["--home", home]);
    expect(next.stderr).not.toMatch(/install-home:/u);
    expect(next.code).toBe(0);
    expect(readdirSync(builds)).toEqual([]);
    expect(readdirSync(join(home, "bin")).toSorted()).toEqual(["pico", "pico-launcher"]);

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
      "pico",
      "--home",
      home,
      "start",
      "",
    ]);
  }, 600_000);
});

describe("install:home files", () => {
  it("kills a build that prints no version within the time limit and fails saying so", () => {
    const root = tempRoot();
    const runtime = join(root, "pico-runtime");
    writeFileSync(runtime, `#!/bin/sh\necho $$ > "${root}/pid"\nexec sleep 30\n`);
    chmodSync(runtime, 0o755);
    expect(() => versionOf(runtime, join(root, "home"), 1000)).toThrow(
      `${runtime} --home ${join(root, "home")} version printed no version within 1s; killed it`,
    );
    expect(isAlive(Number(readFileSync(join(root, "pid"), "utf8").trim()))).toBe(false);
  });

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

describe("install:home hints", () => {
  it("quote a home with an apostrophe the PowerShell way on Windows, doubling the quote, and a $ keeps the PATH line in single quotes", () => {
    expect(hints("C:\\Users\\O'Brien\\pico", "C:\\Users\\O'Brien\\pico\\bin", "win32")).toEqual([
      "Add C:\\Users\\O'Brien\\pico\\bin to PATH, for example in your PowerShell profile:",
      '  $env:Path = "C:\\Users\\O\'Brien\\pico\\bin;$env:Path"',
      "",
      "Then start pico with: pico --home 'C:\\Users\\O''Brien\\pico' start",
    ]);
    expect(hints("C:\\a $x 'b", "C:\\a $x 'b\\bin", "win32")).toEqual([
      "Add C:\\a $x 'b\\bin to PATH, for example in your PowerShell profile:",
      "  $env:Path = 'C:\\a $x ''b\\bin;' + $env:Path",
      "",
      "Then start pico with: pico --home 'C:\\a $x ''b' start",
    ]);
    expect(hints("C:\\pico", "C:\\pico\\bin", "win32").at(-1)).toBe(
      "Then start pico with: pico --home C:\\pico start",
    );
  });

  it("quote a home with an apostrophe the POSIX way elsewhere", () => {
    expect(hints("/home/o'brien/pico", "/home/o'brien/pico/bin", "linux")).toEqual([
      "Add /home/o'brien/pico/bin to PATH, for example in ~/.zshrc or ~/.bashrc:",
      '  export PATH="/home/o\'brien/pico/bin:$PATH"',
      "",
      "Then start pico with: pico --home '/home/o'\\''brien/pico' start",
    ]);
  });
});
