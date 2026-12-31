import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packaged, repo } from "./test/release-mac-package.ts";
import { tempDir, written } from "./test/release-stubs.ts";

const unameStub = `#!/bin/sh
case $1 in
  -s) echo "\${FAKE_OS:-Darwin}" ;;
  -m) echo "\${FAKE_ARCH:-arm64}" ;;
esac
`;

const curlStub = `#!/bin/sh
echo "$*" >> "$HOME/curl-calls"
sleep 1
exit 1
`;

const stubsIn = (dir: string) => {
  mkdirSync(join(dir, "curl-bin"));
  written(join(dir, "curl-bin", "curl"), curlStub);
  mkdirSync(join(dir, "uname-bin"));
  written(join(dir, "uname-bin", "uname"), unameStub);
  return { uname: join(dir, "uname-bin"), curl: join(dir, "curl-bin") };
};

interface Setup {
  readonly home: string;
  readonly user: string;
  readonly curl: string;
  readonly env: Record<string, string>;
}

const setup = (extra: Record<string, string> = {}): Setup => {
  const root = tempDir();
  const user = join(root, "user");
  const home = join(root, "home");
  mkdirSync(user);
  const stubs = stubsIn(root);
  return {
    home,
    user,
    curl: stubs.curl,
    env: { PICO_HOME: home, HOME: user, PATH: `${stubs.uname}:/usr/bin:/bin`, ...extra },
  };
};

const install = (pkg: { out: string }, env: Record<string, string>) => {
  const run = Bun.spawnSync(["/bin/sh"], {
    stdin: Buffer.from(readFileSync(join(pkg.out, "install.sh"))),
    env: { PICO_RELEASE_URL: `file://${pkg.out}`, ...env },
  });
  return {
    code: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
};

const state = (home: string, name: string) =>
  existsSync(join(home, "state", name))
    ? readFileSync(join(home, "state", name), "utf8").trim()
    : "";

const appVersion = (home: string) => {
  const file = join(home, "app", "pico.app", "Contents", "version");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
};

// The app's executable of a home, open as a window is: it runs until the test kills it.
const openApp = (home: string) => {
  const executable = join(home, "app", "pico.app", "Contents", "MacOS", "pico");
  // A sleep that ps lists under the app's path, as it lists Electron.
  const window = Bun.spawn(["sleep", "300"], {
    argv0: executable,
    stdout: "ignore",
    stderr: "ignore",
  });
  const listed = Bun.spawnSync(["ps", "-A", "-o", "command="]).stdout.toString();
  expect(listed).toContain(`${executable} 300`);
  return window;
};

const leftovers = (home: string) =>
  readdirSync(home).filter((name) => name.startsWith(".install-"));

describe("install.sh", { timeout: 60_000 }, () => {
  it("installs into an empty home, starts that version, and prints how to put usepico on PATH for the home it used", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico-launcher"), "utf8")).toContain("# 2026.1229.0");
    expect(run.stdout).toContain(`pico 2026.1229.0 is running in ${home}`);
    expect(run.stdout).toContain(
      `  export PATH='${home}/bin':"$PATH"\n  export PICO_HOME='${home}'\n`,
    );
    expect(leftovers(home)).toEqual([]);
    expect(existsSync(join(home, "..", "user", "stdin-was-the-script"))).toBe(false);
  });

  it("installs into .pico-next in the user's home when PICO_HOME is not set, and prints a PATH line that needs no PICO_HOME", () => {
    const first = packaged("2026.1229.0");
    const { user, env } = setup();
    const run = install(first, { ...env, PICO_HOME: "" });
    expect(run.code).toBe(0);
    expect(state(join(user, ".pico-next"), "running")).toBe("2026.1229.0");
    expect(run.stdout).toContain('  export PATH="$HOME/.pico-next/bin:$PATH"\n');
    expect(run.stdout).not.toContain("PICO_HOME");
  });

  it("takes a relative PICO_HOME as relative to where it runs and prints its absolute path", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    const run = Bun.spawnSync(["/bin/sh"], {
      cwd: join(home, ".."),
      stdin: Buffer.from(readFileSync(join(first.out, "install.sh"))),
      env: { PICO_RELEASE_URL: `file://${first.out}`, ...env, PICO_HOME: "elsewhere" },
    });
    expect(run.exitCode).toBe(0);
    expect(state(join(home, "..", "elsewhere"), "running")).toBe("2026.1229.0");
    expect(run.stdout.toString()).toContain(
      `export PICO_HOME='${join(home, "..", "elsewhere")}'\n`,
    );
  });

  it("quotes a home whose name a shell would split or expand", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    const odd = `${home} it's $HOME`;
    const run = install(first, { ...env, PICO_HOME: odd });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`export PICO_HOME='${odd.replaceAll("'", "'\\''")}'\n`);
  });

  it("replaces a running version, leaving the daemon running the new one", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.0");
    const run = install(packaged("2026.1229.1"), env);
    expect(run.code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.1");
    expect(leftovers(home)).toEqual([]);
  });

  it("refuses a package that differs by one byte from the one install.sh names, and leaves the running version and the home as they were", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1");
    const bytes = readFileSync(second.archive);
    bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 1;
    writeFileSync(second.archive, bytes);
    const run = install(second, env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: pico-2026.1229.1-darwin-arm64.tar.gz has sha256 ");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(existsSync(join(home, "versions", "2026.1229.1"))).toBe(false);
    expect(leftovers(home)).toEqual([]);
  });

  it("exits non-zero and leaves the previous version running when the new one fails its trial", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", ["fail-trial"]), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: pico runs 2026.1229.0, not 2026.1229.1");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("starts the previous version again and exits non-zero when it fails after stopping pico", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", ["refuse-stage"]), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: could not stage 2026.1229.1");
    expect(run.stderr).toContain("starting pico again");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old binaries back and starts pico again when the new pico cannot run", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", [], "#!/bin/sh\nexit 1\n"), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: pico did not start");
    expect(state(home, "running")).not.toBe("");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the old binary when copying it aside stops half way", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const before = readFileSync(join(home, "bin", "usepico"), "utf8");
    const cpBin = join(user, "cp-bin");
    mkdirSync(cpBin);
    written(
      join(cpBin, "cp"),
      '#!/bin/sh\ncase $3 in\n  */.install-*) printf partial > "$3"; exit 1 ;;\nesac\nexec /bin/cp "$@"\n',
    );
    const run = install(packaged("2026.1229.1"), { ...env, PATH: `${cpBin}:${env.PATH}` });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: could not copy");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toBe(before);
    expect(state(home, "running")).not.toBe("");
    expect(leftovers(home)).toEqual([]);
  });

  it("starts pico again when it is terminated after pico was stopped, and still exits with the signal's code", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1", ["hang-stage"]);
    const child = Bun.spawn(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(second.out, "install.sh"))),
      env: { PICO_RELEASE_URL: `file://${second.out}`, ...env },
      stdout: "ignore",
      stderr: "pipe",
    });
    for (let wait = 0; wait < 1000 && !existsSync(join(home, "hung")); wait++) await Bun.sleep(10);
    expect(existsSync(join(home, "hung"))).toBe(true);
    expect(state(home, "running")).toBe("");
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(await new Response(child.stderr).text()).toContain("starting pico again");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("ends with the new binaries when it is run again after an interrupted upgrade", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1", ["hang-start"]);
    const child = Bun.spawn(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(second.out, "install.sh"))),
      env: { PICO_RELEASE_URL: `file://${second.out}`, ...env },
      stdout: "ignore",
      stderr: "ignore",
    });
    for (let wait = 0; wait < 1000 && !existsSync(join(home, "hung-start")); wait++)
      await Bun.sleep(10);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
    const stops = state(home, "stops");
    const run = install(second, env);
    expect(run.code).toBe(0);
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.1");
    expect(readFileSync(join(home, "bin", "pico-launcher"), "utf8")).toContain("# 2026.1229.1");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(state(home, "stops")).toBe(stops);
    expect(appVersion(home)).toBe(state(home, "running"));
    expect(leftovers(home)).toEqual([]);
  });

  it("leaves a daemon that already runs the version running when it is run again", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    expect(install(first, env).code).toBe(0);
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`pico 2026.1229.0 is running in ${home}`);
    expect(state(home, "stops")).toBe("");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("waits through usepico start for a daemon that is not ready yet when it is run again", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    expect(install(first, env).code).toBe(0);
    writeFileSync(join(home, "state", "starting"), "");
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(existsSync(join(home, "state", "starting"))).toBe(false);
    expect(state(home, "stops")).toBe("");
  });

  it("installs the app into the home and prints the command that opens it for that home", () => {
    const { home, env } = setup();
    const run = install(packaged("2026.1229.0"), env);
    expect(run.code).toBe(0);
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(run.stdout).toContain(
      `Open pico's window:\n  open '${home}/app/pico.app' --args --home '${home}'\n`,
    );
    const odd = `${home} it's`;
    const second = install(packaged("2026.1229.0"), { ...env, PICO_HOME: odd });
    expect(second.stdout).toContain(
      `  open '${odd.replaceAll("'", "'\\''")}/app/pico.app' --args --home '${odd.replaceAll("'", "'\\''")}'\n`,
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

  it("installs the app into a home that has pico but no app", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    Bun.spawnSync(["rm", "-rf", join(home, "app")]);
    expect(install(packaged("2026.1229.1"), env).code).toBe(0);
    expect(appVersion(home)).toBe("2026.1229.1");
  });

  it("refuses while the app of that home is open, before it stops pico or changes a file, and installs once the app is closed", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const window = openApp(home);
    try {
      const second = packaged("2026.1229.1");
      const run = install(second, env);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain(
        "error: pico's window is open. Close it, then run this command again",
      );
      expect(state(home, "running")).toBe("2026.1229.0");
      expect(state(home, "stops")).toBe("");
      expect(appVersion(home)).toBe("2026.1229.0");
      expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
      expect(leftovers(home)).toEqual([]);
      window.kill();
      await window.exited;
      expect(install(second, env).code).toBe(0);
      expect(appVersion(home)).toBe("2026.1229.1");
    } finally {
      window.kill();
    }
  });

  it("does not count the open app of another home, nor one whose path only looks like this home's, as this home's window", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const other = setup();
    const nested = `${home}.app-of-another/x`;
    const decoy = `${other.home}`;
    expect(install(packaged("2026.1229.0"), { ...other.env, PICO_HOME: decoy }).code).toBe(0);
    expect(install(packaged("2026.1229.0"), { ...env, PICO_HOME: nested }).code).toBe(0);
    const windows = [openApp(decoy), openApp(nested)];
    try {
      expect(install(packaged("2026.1229.1"), env).code).toBe(0);
      expect(appVersion(home)).toBe("2026.1229.1");
    } finally {
      for (const window of windows) window.kill();
    }
  });

  it("finds the open app of a home whose path has spaces and characters a pattern would read", () => {
    const { home, env } = setup();
    const odd = `${home}/a b[1].*(x)`;
    const mine = { ...env, PICO_HOME: odd };
    expect(install(packaged("2026.1229.0"), mine).code).toBe(0);
    const window = openApp(odd);
    try {
      const run = install(packaged("2026.1229.1"), mine);
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain("window is open");
      expect(appVersion(odd)).toBe("2026.1229.0");
    } finally {
      window.kill();
    }
  });

  it("puts the old app back with the old binaries when the new pico fails after the app was replaced, and removes the new app when there was none", () => {
    const { home, env } = setup();
    const refused = install(packaged("2026.1229.0", ["refuse-stage"]), env);
    expect(refused.code).not.toBe(0);
    expect(existsSync(join(home, "app"))).toBe(false);
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", ["refuse-stage"]), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: could not stage 2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  // A mv that does the move and then runs `after`, as a signal or a window arriving right after that line.
  const wrappedMv = (user: string, when: string, after: string) => {
    const bin = join(user, "mv-bin");
    mkdirSync(bin);
    written(
      join(bin, "mv"),
      `#!/bin/sh\n/bin/mv "$@" || exit $?\ncase "$*" in\n  ${when}) ${after} ;;\nesac\n`,
    );
    return bin;
  };

  it("puts the old app and daemon back when it is terminated right after the new app was moved in", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const mv = wrappedMv(user, "*/.install-*/app?*/app", 'kill -TERM "$PPID"; sleep 1');
    const run = install(packaged("2026.1229.1"), { ...env, PATH: `${mv}:${env.PATH}` });
    expect(run.code).toBe(143);
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old app back when it is terminated right after the old app was moved aside", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const mv = wrappedMv(user, "*/app?*/old/app", 'kill -TERM "$PPID"; sleep 1');
    const run = install(packaged("2026.1229.1"), { ...env, PATH: `${mv}:${env.PATH}` });
    expect(run.code).toBe(143);
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the new app when it is terminated after the new version was staged, and the daemon runs it", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1", ["hang-start"]);
    const child = Bun.spawn(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(second.out, "install.sh"))),
      env: { PICO_RELEASE_URL: `file://${second.out}`, ...env },
      stdout: "ignore",
      stderr: "pipe",
    });
    for (let wait = 0; wait < 1000 && !existsSync(join(home, "hung-start")); wait++)
      await Bun.sleep(10);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
    expect(await new Response(child.stderr).text()).toContain(
      "pico runs 2026.1229.1, or starts it next, so its app stays. Run this command again",
    );
  });

  it("keeps the new app when it is terminated after staging in a home where pico was not running, and starts nothing", async () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    Bun.spawnSync([join(home, "bin", "usepico"), "--home", home, "stop"]);
    expect(state(home, "running")).toBe("");
    const second = packaged("2026.1229.1", ["hang-start"]);
    const child = Bun.spawn(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(second.out, "install.sh"))),
      env: { PICO_RELEASE_URL: `file://${second.out}`, ...env },
      stdout: "ignore",
      stderr: "ignore",
    });
    for (let wait = 0; wait < 1000 && !existsSync(join(home, "hung-start")); wait++)
      await Bun.sleep(10);
    child.kill("SIGTERM");
    expect(await child.exited).toBe(143);
    expect(state(home, "running")).toBe("");
    expect(state(home, "staged")).toBe("2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.1");
    expect(install(second, env).code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(appVersion(home)).toBe("2026.1229.1");
  });

  it("puts the old app and daemon back when a window opens after the first check, while the app is moved aside", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const executable = join(home, "app", "pico.app", "Contents", "MacOS", "pico");
    const mv = wrappedMv(
      user,
      "*/app?*/old/app",
      `perl -e 'exec {"/bin/sleep"} $ARGV[0], "300"' "${executable}" >/dev/null 2>&1 </dev/null & echo $! > "${user}/window-pid"`,
    );
    try {
      const run = install(packaged("2026.1229.1"), { ...env, PATH: `${mv}:${env.PATH}` });
      expect(run.code).not.toBe(0);
      expect(run.stderr).toContain("window is open");
      expect(state(home, "running")).toBe("2026.1229.0");
      expect(appVersion(home)).toBe("2026.1229.0");
      expect(existsSync(join(home, "app", "app"))).toBe(false);
      expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
      expect(leftovers(home)).toEqual([]);
    } finally {
      if (existsSync(join(user, "window-pid")))
        Bun.spawnSync(["kill", readFileSync(join(user, "window-pid"), "utf8").trim()]);
    }
  });

  // A ps that fails from its `from`th call on.
  const failingPs = (user: string, from: number) => {
    const bin = join(user, "ps-bin");
    mkdirSync(bin);
    written(
      join(bin, "ps"),
      `#!/bin/sh\nn=$(cat "${user}/ps-calls" 2>/dev/null || echo 0)\nn=$((n + 1))\necho $n > "${user}/ps-calls"\n[ "$n" -ge ${from} ] && exit 1\nexec /bin/ps "$@"\n`,
    );
    return bin;
  };

  it("refuses before it changes anything when it cannot list the processes", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1"), {
      ...env,
      PATH: `${failingPs(user, 1)}:${env.PATH}`,
    });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("could not check whether pico's window is open");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "usepico"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old app and daemon back when it cannot list the processes after the app was moved aside", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1"), {
      ...env,
      PATH: `${failingPs(user, 2)}:${env.PATH}`,
    });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("could not check whether pico's window is open");
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(appVersion(home)).toBe("2026.1229.0");
    expect(existsSync(join(home, "app", "app"))).toBe(false);
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the old app and says where it is when it cannot put it back", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const bin = join(user, "mv-fail");
    mkdirSync(bin);
    written(
      join(bin, "mv"),
      `#!/bin/sh\ncase "$*" in\n  */.install-*/old/app?*/app) exit 1 ;;\nesac\nexec /bin/mv "$@"\n`,
    );
    const run = install(packaged("2026.1229.1", ["refuse-stage"]), {
      ...env,
      PATH: `${bin}:${env.PATH}`,
    });
    expect(run.code).not.toBe(0);
    const kept = leftovers(home);
    expect(kept).toHaveLength(1);
    const old = join(home, kept[0] ?? "", "old", "app");
    expect(run.stderr).toContain(`could not put back the app; the old one is ${old}`);
    expect(existsSync(join(old, "pico.app"))).toBe(true);
  });

  it("changes nothing about the app when the download is refused", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const second = packaged("2026.1229.1");
    const bytes = readFileSync(second.archive);
    bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 1;
    writeFileSync(second.archive, bytes);
    expect(install(second, env).code).not.toBe(0);
    expect(appVersion(home)).toBe("2026.1229.0");
  });

  it("stops without touching the home when this is not macOS on Apple silicon", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    for (const fake of [{ FAKE_OS: "Linux" }, { FAKE_ARCH: "x86_64" }]) {
      const run = install(first, { ...env, ...fake });
      expect(run.code).not.toBe(0);
      expect(run.stderr).toMatch(
        /^error: pico 2026\.1229\.0 supports macOS on Apple silicon only, not /u,
      );
      expect(existsSync(home)).toBe(false);
    }
  });

  it("downloads from the version's own release on GitHub unless PICO_RELEASE_URL says otherwise", () => {
    const first = packaged("2026.1229.0");
    const { user, curl, env } = setup();
    const run = Bun.spawnSync(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(first.out, "install.sh"))),
      env: { ...env, PATH: `${curl}:${env.PATH}` },
    });
    expect(run.exitCode).not.toBe(0);
    expect(readFileSync(join(user, "curl-calls"), "utf8")).toContain(
      ` https://github.com/${repo}/releases/download/2026.1229.0/pico-2026.1229.0-darwin-arm64.tar.gz`,
    );
    expect(run.stderr.toString()).toContain(
      `error: could not download https://github.com/${repo}/releases/download/2026.1229.0/pico-2026.1229.0-darwin-arm64.tar.gz`,
    );
  });

  it("removes its temporary directory when it is interrupted", async () => {
    const first = packaged("2026.1229.0");
    const { home, curl, env } = setup();
    const child = Bun.spawn(["/bin/sh"], {
      stdin: Buffer.from(readFileSync(join(first.out, "install.sh"))),
      env: { ...env, PATH: `${curl}:${env.PATH}` },
      stdout: "ignore",
      stderr: "ignore",
    });
    for (let wait = 0; wait < 1000 && !(existsSync(home) && leftovers(home).length > 0); wait++)
      await Bun.sleep(10);
    expect(leftovers(home)).toHaveLength(1);
    child.kill("SIGINT");
    expect(await child.exited).toBe(130);
    expect(leftovers(home)).toEqual([]);
  });

  it("runs nothing when the download stops before its last line", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    const script = readFileSync(join(first.out, "install.sh"), "utf8");
    const cut = script.slice(0, script.lastIndexOf("main"));
    const run = Bun.spawnSync(["/bin/sh"], {
      stdin: Buffer.from(`${cut}ma`),
      env: { PICO_RELEASE_URL: `file://${first.out}`, ...env },
    });
    expect(run.exitCode).not.toBe(0);
    expect(existsSync(home)).toBe(false);
  });
});
