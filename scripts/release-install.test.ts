import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { packageRelease } from "./release-package.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const tempDir = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-install-")));
  roots.push(root);
  return root;
};

const launcherStub = `#!/bin/sh
[ -c /dev/stdin ] || echo launcher >> "$HOME/stdin-was-the-script"
cmd=$1
home=$3
state="$home/state"
case $cmd in
  status)
    current=$(cat "$state/current" 2>/dev/null)
    running=$(cat "$state/running" 2>/dev/null)
    staged=null
    [ -s "$state/staged" ] && staged="{\\"version\\":\\"$(cat "$state/staged")\\",\\"attempts\\":0}"
    if [ -n "$running" ]; then
      printf '{"current":"%s","previous":null,"staged":%s,"running":"%s","launcher":{"pid":1},"exited":null}\\n' "$current" "$staged" "$running"
    else
      printf '{"current":"%s","previous":null,"staged":%s,"running":null,"launcher":null,"exited":null}\\n' "$current" "$staged"
    fi
    ;;
  stage)
    release=$4
    if [ -f "$release/refuse-stage" ]; then
      echo "pico-launcher: refused to stage" >&2
      exit 1
    fi
    if [ -f "$release/hang-stage" ]; then
      touch "$home/hung"
      sleep 2
      exit 1
    fi
    version=$(sed -n 's/.*"version":"\\([^"]*\\)".*/\\1/p' "$release/release.json")
    mkdir -p "$home/versions" "$state"
    if [ "$version" = "$(cat "$state/current" 2>/dev/null)" ] || [ "$version" = "$(cat "$state/staged" 2>/dev/null)" ]; then
      echo "already current or staged"
      exit 0
    fi
    mv "$release" "$home/versions/$version"
    if [ -s "$state/current" ]; then echo "$version" > "$state/staged"; else echo "$version" > "$state/current"; fi
    ;;
esac
`;

const picoStub = `#!/bin/sh
[ -c /dev/stdin ] || echo pico >> "$HOME/stdin-was-the-script"
home=$2
state="$home/state"
case $3 in
  start)
    mkdir -p "$state"
    if [ -s "$state/running" ]; then
      if [ -f "$state/starting" ]; then sleep 1; rm "$state/starting"; fi
      echo "pico is already running"
    elif [ -s "$state/staged" ]; then
      staged=$(cat "$state/staged")
      if [ -f "$home/versions/$staged/hang-start" ]; then
        rm "$home/versions/$staged/hang-start"
        touch "$home/hung-start"
        sleep 2
        exit 1
      fi
      if [ -f "$home/versions/$staged/fail-trial" ]; then
        rm "$state/staged"
        cp "$state/current" "$state/running"
      else
        echo "$staged" > "$state/running"
      fi
    else
      cp "$state/current" "$state/running"
    fi
    echo "pico is running"
    ;;
  stop)
    echo stop >> "$state/stops"
    rm -f "$state/running"
    echo "pico stopped"
    ;;
esac
`;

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

const written = (path: string, text: string, mode = 0o755) => writeFileSync(path, text, { mode });

const repo = "example/pico";

const stubsIn = (dir: string) => {
  mkdirSync(join(dir, "curl-bin"));
  written(join(dir, "curl-bin", "curl"), curlStub);
  mkdirSync(join(dir, "uname-bin"));
  written(join(dir, "uname-bin", "uname"), unameStub);
  return { uname: join(dir, "uname-bin"), curl: join(dir, "curl-bin") };
};

const packaged = (
  version: string,
  markers: ReadonlyArray<string> = [],
  pico = `${picoStub}# ${version}\n`,
) => {
  const root = tempDir();
  mkdirSync(join(root, "binaries"));
  written(join(root, "binaries", "pico"), pico);
  written(join(root, "binaries", "pico-launcher"), `${launcherStub}# ${version}\n`);
  const release = join(root, "stage", "release");
  mkdirSync(release, { recursive: true });
  writeFileSync(join(release, "release.json"), `{"version":"${version}","commit":"abc"}\n`);
  for (const marker of markers) writeFileSync(join(release, marker), "");
  const out = join(root, "out");
  const { archive } = packageRelease({
    stage: join(root, "stage"),
    binaries: join(root, "binaries"),
    version,
    repo,
    out,
  });
  return { out, archive, version };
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

const leftovers = (home: string) =>
  readdirSync(home).filter((name) => name.startsWith(".install-"));

describe("install.sh", () => {
  it("installs into an empty home, starts that version, and prints how to put pico on PATH for the home it used", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(state(home, "running")).toBe("2026.1229.0");
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.0");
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
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.1");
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
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.0");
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
    expect(leftovers(home)).toEqual([]);
  });

  it("puts the old binaries back and starts pico again when the new pico cannot run", () => {
    const { home, env } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const run = install(packaged("2026.1229.1", [], "#!/bin/sh\nexit 1\n"), env);
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: pico did not start");
    expect(state(home, "running")).not.toBe("");
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.0");
    expect(leftovers(home)).toEqual([]);
  });

  it("keeps the old binary when copying it aside stops half way", () => {
    const { home, env, user } = setup();
    expect(install(packaged("2026.1229.0"), env).code).toBe(0);
    const before = readFileSync(join(home, "bin", "pico"), "utf8");
    const cpBin = join(user, "cp-bin");
    mkdirSync(cpBin);
    written(
      join(cpBin, "cp"),
      '#!/bin/sh\ncase $3 in\n  */.install-*) printf partial > "$3"; exit 1 ;;\nesac\nexec /bin/cp "$@"\n',
    );
    const run = install(packaged("2026.1229.1"), { ...env, PATH: `${cpBin}:${env.PATH}` });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain("error: could not copy");
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toBe(before);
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
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.0");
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
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.0");
    expect(state(home, "running")).toBe("2026.1229.1");
    const stops = state(home, "stops");
    const run = install(second, env);
    expect(run.code).toBe(0);
    expect(readFileSync(join(home, "bin", "pico"), "utf8")).toContain("# 2026.1229.1");
    expect(readFileSync(join(home, "bin", "pico-launcher"), "utf8")).toContain("# 2026.1229.1");
    expect(state(home, "running")).toBe("2026.1229.1");
    expect(state(home, "stops")).toBe(stops);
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

  it("waits through pico start for a daemon that is not ready yet when it is run again", () => {
    const first = packaged("2026.1229.0");
    const { home, env } = setup();
    expect(install(first, env).code).toBe(0);
    writeFileSync(join(home, "state", "starting"), "");
    const run = install(first, env);
    expect(run.code).toBe(0);
    expect(existsSync(join(home, "state", "starting"))).toBe(false);
    expect(state(home, "stops")).toBe("");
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

describe("packageRelease", () => {
  it("writes the archive with bin/ and release/, its sha256 in shasum's format, and an install.sh that names that version and sha256", () => {
    const pkg = packaged("2026.1229.0");
    expect(readdirSync(pkg.out).toSorted()).toEqual([
      "install.sh",
      "pico-2026.1229.0-darwin-arm64.tar.gz",
      "pico-2026.1229.0-darwin-arm64.tar.gz.sha256",
    ]);
    const listing = Bun.spawnSync(["tar", "-tzf", pkg.archive]).stdout.toString();
    expect(
      listing
        .split("\n")
        .filter((path) => /^(\.\/)?(bin|release)\/[^/]+$/u.test(path))
        .map((path) => path.replace(/^\.\//u, ""))
        .toSorted(),
    ).toEqual(["bin/pico", "bin/pico-launcher", "release/release.json"]);
    const sha = readFileSync(`${pkg.archive}.sha256`, "utf8");
    const check = Bun.spawnSync(["shasum", "-a", "256", "-c", "-"], {
      cwd: pkg.out,
      stdin: Buffer.from(sha),
    });
    expect(check.exitCode).toBe(0);
    const script = readFileSync(join(pkg.out, "install.sh"), "utf8");
    expect(script).toContain(
      `version='2026.1229.0'\nsha256='${sha.split(" ")[0]}'\nrepo='${repo}'\n`,
    );
    expect(script.trimEnd().split("\n").at(-1)).toBe("main");
  });

  it("refuses a release of another version and a name that is no published version", () => {
    const root = tempDir();
    mkdirSync(join(root, "binaries"));
    mkdirSync(join(root, "stage", "release"), { recursive: true });
    writeFileSync(join(root, "stage", "release", "release.json"), '{"version":"2026.1229.0"}\n');
    const options = {
      stage: join(root, "stage"),
      binaries: join(root, "binaries"),
      repo,
      out: join(root, "out"),
    };
    expect(() => packageRelease({ ...options, version: "2026.1229.1" })).toThrow(
      "is version 2026.1229.0, not 2026.1229.1",
    );
    expect(() => packageRelease({ ...options, version: "f28009b90c7f" })).toThrow(
      "f28009b90c7f is not a version of the form YYYY.MMDD.N",
    );
    expect(existsSync(join(root, "out"))).toBe(false);
  });
});
