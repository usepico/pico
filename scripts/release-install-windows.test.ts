import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packageRelease } from "./release-package.ts";
import { launcherStub, picoStub, tempDir, written } from "./test/release-stubs.ts";

const repo = "example/pico";

const packaged = (
  version: string,
  markers: ReadonlyArray<string> = [],
  pico = `${picoStub}# ${version}\n`,
  launcher = `${launcherStub}# ${version}\n`,
) => {
  const root = tempDir();
  mkdirSync(join(root, "binaries"));
  written(join(root, "binaries", "usepico.exe"), pico);
  written(join(root, "binaries", "pico-launcher.exe"), launcher);
  const release = join(root, "stage", "release");
  mkdirSync(release, { recursive: true });
  writeFileSync(join(release, "release.json"), `{"version":"${version}","commit":"abc"}\n`);
  for (const marker of markers) writeFileSync(join(release, marker), "");
  mkdirSync(join(root, "stage", "app"), { recursive: true });
  writeFileSync(join(root, "stage", "app", "pico.exe"), "");
  writeFileSync(join(root, "stage", "app", "version"), `${version}\n`);
  const out = join(root, "out");
  const { archive } = packageRelease({
    target: "windows-x64",
    stage: join(root, "stage"),
    binaries: join(root, "binaries"),
    version,
    repo,
    out,
  });
  return { out, archive, version };
};

const setup = (linkable = true) => {
  const root = tempDir();
  const home = join(root, "home");
  const user = join(root, "user");
  mkdirSync(user);
  mkdirSync(join(root, "System32"));
  written(join(root, "System32", "tar.exe"), '#!/bin/sh\nexec /usr/bin/tar "$@"\n');
  mkdirSync(join(root, "path"));
  written(
    join(root, "path", "cmd.exe"),
    linkable
      ? '#!/bin/sh\nexec ln -s "$6" "$5"\n'
      : '#!/bin/sh\necho "You do not have sufficient privilege to perform this operation." >&2\nexit 1\n',
  );
  return {
    home,
    user,
    env: {
      PICO_HOME: home,
      USERPROFILE: user,
      SystemRoot: root,
      PROCESSOR_ARCHITECTURE: "AMD64",
      TMPDIR: root,
      PATH: `${join(root, "path")}:/usr/bin:/bin:${process.env.PATH ?? ""}`,
    } as Record<string, string>,
  };
};

// Get-CimInstance is Windows only: the double lists the executable paths that FAKE_PROCESSES holds, one a line, or fails when FAKE_CIM_FAILS is set.
const processes = `function Get-CimInstance { [CmdletBinding()] param([Parameter(Position = 0)]$ClassName) if ($env:FAKE_CIM_FAILS) { Write-Error 'Access denied' } elseif ($env:FAKE_PROCESSES) { Get-Content -LiteralPath $env:FAKE_PROCESSES | ForEach-Object { [pscustomobject]@{ ExecutablePath = $_ } } } };`;

const powershell = (script: string, env: Record<string, string>) => {
  const run = Bun.spawnSync(
    ["pwsh", "-NoProfile", "-NonInteractive", "-Command", `${processes} ${script}`],
    {
      env,
    },
  );
  return { code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
};

const install = (pkg: { out: string }, env: Record<string, string>, location = ".") =>
  powershell(
    `Set-Location -LiteralPath '${location}'; iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}'))`,
    { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
  );

const state = (home: string, name: string) =>
  existsSync(join(home, "state", name))
    ? readFileSync(join(home, "state", name), "utf8").trim()
    : "";

const appVersion = (home: string) => {
  const file = join(home, "app", "version");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

const openApps = (root: string, ...paths: ReadonlyArray<string>) => {
  const file = join(root, "processes.txt");
  writeFileSync(file, paths.join("\n"));
  return { FAKE_PROCESSES: file };
};

const leftovers = (home: string) =>
  readdirSync(home).filter((name) => name.startsWith(".install-"));

describe("install.ps1", { timeout: 60_000 }, () => {
  it("installs into an empty home, starts that version, and prints how to put usepico on PATH for the home it used", () => {
    const { home, env } = setup();
    const run = install(packaged("2026.1229.0"), env);
    expect(run.code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico-launcher.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(run.stdout).toContain(`pico 2026.1229.0 is running in ${home}`);
    expect(run.stdout).toContain(`  $env:Path = '${home}/bin;' + $env:Path\n`);
    expect(run.stdout).toContain(`  $env:PICO_HOME = '${home}'\n`);
    expect(leftovers(home)).toEqual([]);
  });

  it("installs into .pico-next in the user's profile when PICO_HOME is not set, and prints no PICO_HOME", () => {
    const { user, env } = setup();
    const run = install(packaged("2026.1229.0"), { ...env, PICO_HOME: "" });
    expect(run.code).toBe(0);
    expect(state(join(user, ".pico-next"), "running")).toBe("2026.1229.0");
    expect(run.stdout).not.toContain("PICO_HOME");
  });

  it("takes a relative PICO_HOME as relative to where it runs", () => {
    const { home, env } = setup();
    const run = install(
      packaged("2026.1229.0"),
      { ...env, PICO_HOME: "elsewhere" },
      join(home, ".."),
    );
    expect(run.code).toBe(0);
    expect(state(join(home, "..", "elsewhere"), "running")).toBe("2026.1229.0");
  });

  it("quotes a home whose name contains spaces and a quote", () => {
    const { home, env } = setup();
    const odd = `${home} it's here`;
    const run = install(packaged("2026.1229.0"), { ...env, PICO_HOME: odd });
    expect(run.code).toBe(0);
    expect(state(odd, "running")).toBe("2026.1229.0");
    expect(run.stdout).toContain(`  $env:PICO_HOME = '${odd.replaceAll("'", "''")}'\n`);
  });

  it("replaces a running version, leaving the daemon running the new one", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1"), env);
    expect(run.code).toBe(0);
    expect(state(home, "stops")).toBe("stop");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.1");
    expect(leftovers(home)).toEqual([]);
  });

  it("leaves a daemon that already runs the version running when it is run again", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    expect(install(first, env).code).toBe(0);
    const files = ["usepico.exe", "pico-launcher.exe"].map((name) => join(home, "bin", name));
    const before = files.map((file) => statSync(file).ino);
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(files.map((file) => statSync(file).ino)).toEqual(before);
    expect(state(home, "stops")).toBe("");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(() => process.kill(Number(state(home, "launcher")), 0)).not.toThrow();
    expect(leftovers(home)).toEqual([]);
  });

  it("refuses a package that differs by one byte from the one install.ps1 names, and leaves the running version and the home as they were", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1");
    const bytes = readFileSync(second.archive);
    bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 1;
    writeFileSync(second.archive, bytes);
    const run = install(second, env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico install: pico-2026.1229.1-windows-x64.tar.gz has sha256 ");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(state(home, "stops")).toBe("");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("installs the app into the home and prints the command that opens it for that home", () => {
    const { home, env } = setup();
    const run = install(packaged("2026.1229.0"), env);
    expect(run.code).toBe(0);
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(run.stdout).toContain(
      `Open pico's window:\n  & '${home}/app/pico.exe' --home '${home}'\n`,
    );
    const odd = `${home} it's`;
    const second = install(packaged("2026.1229.0"), { ...env, PICO_HOME: odd });
    expect(second.stdout).toContain(
      `  & '${odd.replaceAll("'", "''")}/app/pico.exe' --home '${odd.replaceAll("'", "''")}'\n`,
    );
  });

  it("replaces the app together with the daemon on an upgrade", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    expect(install(packaged("2026.1229.1"), env).code).toBe(0);
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(leftovers(home)).toEqual([]);
  });

  it("refuses while a process runs from the app of that home, before it stops pico or changes a file, and ignores processes of other apps", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1");
    const other = openApps(
      join(home, ".."),
      join(home, "bin", "usepico.exe"),
      `${home}-app/app/pico.exe`,
      `${home}/application/pico.exe`,
    );
    const quiet = install(second, { ...env, ...other });
    expect(quiet.code).toBe(0);
    expect(appVersion(home)).toBe("2026.1229.1");
    const third = packaged("2026.1229.2");
    const open = openApps(join(home, ".."), join(home, "app", "pico.exe"));
    const stops = state(home, "stops");
    const run = install(third, { ...env, ...open });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico's window is open. Close it, then run this command again");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(state(home, "stops")).toBe(stops);
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.1");
    expect(leftovers(home)).toEqual([]);
  });

  it("finds the open app of a home whose path has spaces and characters a pattern would read", () => {
    const { home, env } = setup();
    const odd = `${home}/a b[1].*(x)`;
    expect(install(packaged("2026.1229.0"), { ...env, PICO_HOME: odd }).code).toBe(0);
    const run = install(packaged("2026.1229.1"), {
      ...env,
      PICO_HOME: odd,
      ...openApps(join(home, ".."), join(odd, "app", "pico.exe")),
    });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("window is open");
    expect(appVersion(odd)).toBe("2026.1229.0");
  });

  it("puts the old app back with the old binaries when the new pico fails after the app was replaced, and removes the new app when there was none", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0", ["refuse-stage"]), env).code).not.toBe(0);
    expect(existsSync(join(home, "app"))).toBe(false);
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", ["refuse-stage"]), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("could not stage 2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the old app and the old binaries when the app cannot be moved aside because a window opened after the check", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    // A directory that a program holds open cannot be renamed on Windows; here one that is not writable cannot.
    chmodSync(join(home, "app"), 0o555);
    const run = install(packaged("2026.1229.1"), env);
    chmodSync(join(home, "app"), 0o755);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("could not move");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the new app when pico was not running and the new pico fails after staging, and starts nothing", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    Bun.spawnSync([join(home, "bin", "usepico.exe"), "--home", home, "stop"]);
    expect(state(home, "running")).toBe("");
    const run = install(packaged("2026.1229.1", [], "#!/bin/sh\nexit 1\n"), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico did not start");
    expect(run.stdout).toContain(
      "pico runs 2026.1229.1, or starts it next, so its app stays. Run this command again",
    );
    expect(state(home, "running")).toBe("");
    expect(state(home, "staged")).toBe("2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
  });

  it("refuses before it changes anything when it cannot tell whether the window is open", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1"), { ...env, FAKE_CIM_FAILS: "1" });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("could not check whether pico's window is open");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(state(home, "stops")).toBe("");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old binaries back and starts the previous version again when it fails to stage after stopping pico", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const staged = install(packaged("2026.1229.1", ["refuse-stage"]), env);
    expect(staged.code).not.toBe(0);
    expect(staged.stderr).toContain("could not stage 2026.1229.1");
    expect(staged.stdout).toContain("starting pico again");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico-launcher.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old binaries back and keeps pico running when the new pico cannot start", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const broken = install(packaged("2026.1229.2", [], "#!/bin/sh\nexit 1\n"), env);
    expect(broken.code).not.toBe(0);
    expect(broken.stderr).toContain("pico did not start");
    expect(state(home, "running")).not.toBe("");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("kills a launcher that outlives a failed start by its pid, and does not ask the new pico to stop it, before it puts the old binaries back", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(
      packaged("2026.1229.1", ["fail-start"], `${picoStub}# 2026.1229.1 hang-stop\n`),
      env,
    );
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico did not start");
    expect(run.stdout).not.toContain("could not put back");
    expect(state(home, "stops")).toBe("stop");
    expect(state(home, "start-while-launcher-alive")).toBe("");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico-launcher.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(state(home, "running")).not.toBe("");
    expect(leftovers(home)).toEqual([]);
  });

  it("stops the failed release's launcher before it starts pico again when the new package has the same binaries", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(
      packaged(
        "2026.1229.1",
        ["fail-start"],
        `${picoStub}# 2026.1229.0\n`,
        `${launcherStub}# 2026.1229.0\n`,
      ),
      env,
    );
    expect(run.code).not.toBe(0);
    expect(run.stdout).toContain("starting pico again");
    expect(state(home, "start-while-launcher-alive")).toBe("");
    expect(state(home, "running")).not.toBe("");
    expect(leftovers(home)).toEqual([]);
  });

  it("asks the old launcher for the status in recovery, and recovers when the new launcher cannot report one", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const pkg = packaged(
      "2026.1229.1",
      ["fail-start"],
      undefined,
      `${launcherStub.replace("status)", "status) exit 126 ;;\n  unreported)")}# 2026.1229.1\n`,
    );
    const run = powershell(
      `$global:LASTEXITCODE = 7
       $failed = 0
       $tls = [Net.ServicePointManager]::SecurityProtocol
       try { iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}')) } catch { [Console]::Error.WriteLine($_.Exception.Message); $failed = 1 }
       "exit=$LASTEXITCODE tls=$($tls -eq [Net.ServicePointManager]::SecurityProtocol) failed=$failed"`,
      { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
    );
    expect(run.stdout).toContain("exit=7 tls=True failed=1");
    expect(run.stdout).toContain("starting pico again");
    expect(state(home, "start-while-launcher-alive")).toBe("");
    expect(readFileSync(join(home, "bin", "usepico.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico-launcher.exe"), "utf8")).toContain("# 2026.1229.0");
    expect(state(home, "running")).not.toBe("");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps its temporary directory, says where the old binary is, and restores the caller's session when it cannot put a binary back and cannot start pico", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const pkg = packaged(
      "2026.1229.1",
      ["lock-bin", "refuse-stage"],
      "#!/nonexistent/interpreter\n# 2026.1229.1\n",
    );
    const run = powershell(
      `$global:LASTEXITCODE = 7
       $failed = 0
       $tls = [Net.ServicePointManager]::SecurityProtocol
       try { iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}')) } catch { [Console]::Error.WriteLine($_.Exception.Message); $failed = 1 }
       "exit=$LASTEXITCODE tls=$($tls -eq [Net.ServicePointManager]::SecurityProtocol) failed=$failed"`,
      { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
    );
    try {
      expect(run.stdout).toContain("exit=7 tls=True failed=1");
      const [left] = leftovers(home);
      expect(left).toBeDefined();
      const kept = join(home, left ?? "", "old", "usepico.exe");
      expect(run.stdout).toContain(`could not put back usepico.exe; the old one is ${kept}`);
      expect(run.stdout).toContain(`keeping ${join(home, left ?? "")}`);
      expect(readFileSync(kept, "utf8")).toContain("# 2026.1229.0");
    } finally {
      chmodSync(join(home, "bin"), 0o755);
    }
  });

  it("stops a launcher that has no running version yet, and waits for it to exit before it replaces anything", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const launcher = Bun.spawn(["sleep", "100"]);
    try {
      writeFileSync(join(home, "state", "running"), "");
      writeFileSync(join(home, "state", "launcher"), String(launcher.pid));
      writeFileSync(join(home, "state", "linger"), "");
      const run = install(packaged("2026.1229.1"), env);
      expect(run.code).toBe(0);
      expect(state(home, "stops")).toBe("stop");
      expect(state(home, "start-while-launcher-alive")).toBe("");
      expect(state(home, "running")).toBe("2026.1229.1");
    } finally {
      launcher.kill();
    }
  });

  it("does not stop a running pico when it fails before it replaces anything", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1"), {
      ...env,
      PICO_RELEASE_URL: `file://${home}/none`,
    });
    expect(run.code).not.toBe(0);
    expect(state(home, "stops")).toBe("");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(() => process.kill(Number(state(home, "launcher")), 0)).not.toThrow();
  });

  it.each([
    { markers: ["lock-tmp"], code: 0, message: "" },
    { markers: ["lock-tmp", "refuse-stage"], code: 1, message: "could not stage 2026.1229.1" },
  ])(
    "keeps its outcome and restores the caller's session when it cannot delete its temporary directory",
    ({ markers, code, message }) => {
      const { home, env } = setup();
      expect(install(packaged("2026.1229.0"), env).code).toBe(0);
      const pkg = packaged("2026.1229.1", markers);
      const run = powershell(
        `$global:LASTEXITCODE = 7
         $failed = 0
         $tls = [Net.ServicePointManager]::SecurityProtocol
         try { iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}')) } catch { [Console]::Error.WriteLine($_.Exception.Message); $failed = 1 }
         "exit=$LASTEXITCODE tls=$($tls -eq [Net.ServicePointManager]::SecurityProtocol) failed=$failed"`,
        { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
      );
      const [left] = leftovers(home);
      try {
        expect(left).toBeDefined();
        expect(run.stdout).toContain(
          `warning: could not delete ${join(home, left ?? "")}; delete it yourself`,
        );
        expect(run.stdout).toContain(`exit=7 tls=True failed=${code}`);
        expect(run.stderr).toContain(message);
      } finally {
        chmodSync(join(home, left ?? "", "locked"), 0o755);
      }
    },
  );

  it("retries deleting its temporary directory, and prints no warning when a later try succeeds", () => {
    const { home, env } = setup();
    const run = install(packaged("2026.1229.0", ["lock-tmp", "unlock-soon"]), env);
    expect(run.code).toBe(0);
    expect(run.stdout).not.toContain("warning");
    expect(leftovers(home)).toEqual([]);
  });

  it("reads LASTEXITCODE under strict mode, and leaves it absent when the caller never set it", () => {
    const { env } = setup();
    const pkg = packaged("2026.1229.0");
    const run = powershell(
      `Set-StrictMode -Version Latest
       $had = [bool](Get-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue)
       iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}'))
       $has = [bool](Get-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue)
       "before=$had after=$has"`,
      { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
    );
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("pico 2026.1229.0 is running");
    expect(run.stdout.trim().split("\n").at(-1)).toBe("before=False after=False");
  });

  it("leaves the previous version running when the new one fails its trial", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", ["fail-trial"]), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico runs 2026.1229.0, not 2026.1229.1");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
  });

  it("stops before it changes anything, and names Developer Mode, when it cannot create a symbolic link", () => {
    const { home, env } = setup(false);
    const run = install(packaged("2026.1229.0"), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("Developer Mode");
    expect(existsSync(home)).toBe(false);
  });

  it("stops without touching the home on another processor", () => {
    const { home, env } = setup();
    const run = install(packaged("2026.1229.0"), { ...env, PROCESSOR_ARCHITECTURE: "ARM64" });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("pico 2026.1229.0 supports Windows on x64 only, not ARM64");
    expect(existsSync(home)).toBe(false);
  });

  it("reports a failure to its caller and leaves the caller's session open and as it was", () => {
    const { env } = setup();
    const pkg = packaged("2026.1229.0");
    const run = powershell(
      `$ErrorActionPreference = 'Continue'
       $global:LASTEXITCODE = 7
       $before = @(Get-Variable | ForEach-Object Name) + @(Get-ChildItem Function: | ForEach-Object Name) + @(Get-ChildItem Env: | ForEach-Object Name)
       $tls = [Net.ServicePointManager]::SecurityProtocol
       $where = (Get-Location).Path
       $failed = ''
       try { iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}')) } catch { $failed = $_.Exception.Message }
       $after = @(Get-Variable | ForEach-Object Name) + @(Get-ChildItem Function: | ForEach-Object Name) + @(Get-ChildItem Env: | ForEach-Object Name)
       [pscustomobject]@{
         failed = $failed
         added = @($after | Where-Object { $before -notcontains $_ -and $_ -notin '_','PSItem','failed','after','tls','where','before' })
         exit = $LASTEXITCODE
         tls = ($tls -eq [Net.ServicePointManager]::SecurityProtocol)
         where = ($where -eq (Get-Location).Path)
       } | ConvertTo-Json -Compress
       'session still open'`,
      { PICO_RELEASE_URL: `file://${pkg.out}/missing`, ...env },
    );
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("session still open");
    expect(JSON.parse(run.stdout.split("\n").find((line) => line.startsWith("{")) ?? "")).toEqual({
      failed: `pico install: could not download file://${pkg.out}/missing/pico-2026.1229.0-windows-x64.tar.gz`,
      added: [],
      exit: 7,
      tls: true,
      where: true,
    });
  });

  it("changes nothing in the caller's session when it succeeds", () => {
    const { env } = setup();
    const pkg = packaged("2026.1229.0");
    const run = powershell(
      `$global:LASTEXITCODE = 7
       $before = @(Get-Variable | ForEach-Object Name) + @(Get-ChildItem Function: | ForEach-Object Name) + @(Get-ChildItem Env: | ForEach-Object Name)
       $path = $env:Path
       iex ([IO.File]::ReadAllText('${join(pkg.out, "install.ps1")}'))
       $after = @(Get-Variable | ForEach-Object Name) + @(Get-ChildItem Function: | ForEach-Object Name) + @(Get-ChildItem Env: | ForEach-Object Name)
       @($after | Where-Object { $before -notcontains $_ -and $_ -notin '_','PSItem','after','path','before' }) + "exit=$LASTEXITCODE"`,
      { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
    );
    expect(run.code).toBe(0);
    expect(run.stdout.trim().split("\n").at(-1)).toBe("exit=7");
    expect(run.stdout).not.toMatch(/^(version|asset|tmp|stopped|finished|bin)$/mu);
  });

  it("is ASCII without a byte order mark, and runs nothing when the download stops before its last line", () => {
    const pkg = packaged("2026.1229.0");
    const bytes = readFileSync(join(pkg.out, "install.ps1"));
    expect(bytes.every((byte) => byte < 128)).toBe(true);
    const { home, env } = setup();
    const cut = bytes.toString("utf8").trimEnd().slice(0, -2);
    const run = powershell(`iex @'\n${cut}\n'@`, {
      PICO_RELEASE_URL: `file://${pkg.out}`,
      ...env,
    });
    expect(run.stderr).not.toBe("");
    expect(existsSync(home)).toBe(false);
  });
});

describe("packageRelease for windows-x64", () => {
  it("writes the archive with bin/ and release/, its sha256 in shasum's format, and an install.ps1 that names that version and sha256", () => {
    const pkg = packaged("2026.1229.0");
    expect(readdirSync(pkg.out).toSorted()).toEqual([
      "install.ps1",
      "pico-2026.1229.0-windows-x64.tar.gz",
      "pico-2026.1229.0-windows-x64.tar.gz.sha256",
    ]);
    const listing = Bun.spawnSync(["tar", "-tzf", pkg.archive]).stdout.toString();
    expect(
      listing
        .split("\n")
        .filter((path) => /^(\.\/)?(bin|release)\/[^/]+$/u.test(path))
        .map((path) => path.replace(/^\.\//u, ""))
        .toSorted(),
    ).toEqual(["bin/pico-launcher.exe", "bin/usepico.exe", "release/release.json"]);
    const sha = readFileSync(`${pkg.archive}.sha256`, "utf8");
    const script = readFileSync(join(pkg.out, "install.ps1"), "utf8");
    expect(script).toContain(
      `$version = '2026.1229.0'\n  $sha256 = '${sha.split(" ")[0]}'\n  $repo = '${repo}'\n`,
    );
  });
});
