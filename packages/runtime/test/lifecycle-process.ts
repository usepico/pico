import * as Effect from "effect/Effect";
import { finished, tempDir, writeFile } from "./runtime-process.ts";

const repo = `${import.meta.dirname}/../../..`;
const main = `${import.meta.dirname}/../src/main.ts`;

interface Built {
  readonly pico: string;
  readonly launcher: string;
}

// Cargo names each binary it builds. Each test file builds into a target directory of its own: on an
// ovnfs checkout, cargo test fails to relink a build script that another cargo command built into
// target/, and a cargo build that finds its binaries fresh still relinks them, so a test file running
// beside another one would see the binaries it spawns vanish for a moment.
export const builtInto = (targetDir: string) =>
  Effect.sync((): Built => {
    const build = Bun.spawnSync(
      [
        "cargo",
        "build",
        "--locked",
        "--bin",
        "pico",
        "--bin",
        "pico-launcher",
        "--message-format=json-render-diagnostics",
      ],
      {
        cwd: repo,
        env: { ...Bun.env, CARGO_TARGET_DIR: `${repo}/target/${targetDir}` },
        stderr: "inherit",
        timeout: 600_000,
      },
    );
    if (build.exitCode !== 0) throw new Error(`cargo build exited ${build.exitCode}`);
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
  });

export const built = builtInto("lifecycle-test");

// Passes a SIGTERM on to the daemon once wait returns, after it creates <root>/stopping.
const stopAfter = (root: string, wait: string) => `for arg; do
  if [ "$arg" = daemon ]; then
    trap 'touch "${root}/stopping"; ${wait}; kill -TERM $child' TERM
    "${process.execPath}" "${main}" "$@" <&0 &
    child=$!
    wait $child
    wait $child
    exit $?
  fi
done
`;

// A source build named dev: the launcher runs it as a home's pico-runtime, as it would a compiled one.
// A held-boot daemon starts once <root>/boot exists, so a test can see it before it is ready. A
// never-ready daemon reads its stdin until the launcher goes and never prints the ready line. A
// slow-stop daemon stops two seconds after SIGTERM, and a held-stop one once <root>/stop exists.
const daemons = (root: string) => ({
  plain: "",
  "held-boot": `for arg; do [ "$arg" = daemon ] && until [ -e "${root}/boot" ]; do sleep 0.02; done; done\n`,
  "never-ready": 'for arg; do [ "$arg" = daemon ] && exec cat >/dev/null; done\n',
  "slow-stop": stopAfter(root, "sleep 2"),
  "held-stop": stopAfter(root, `until [ -e "${root}/stop" ]; do sleep 0.02; done`),
});

type Daemon = keyof ReturnType<typeof daemons>;

export const installed = (root: string, binaries: Built, daemon: Daemon = "plain") =>
  Effect.gen(function* () {
    const home = `${root}/home`;
    const runtime = `${root}/build/pico-runtime`;
    const wait = daemons(root)[daemon];
    yield* writeFile(runtime, `#!/bin/sh\n${wait}exec "${process.execPath}" "${main}" "$@"\n`);
    Bun.spawnSync(["chmod", "+x", runtime]);
    const stage = Bun.spawnSync([binaries.launcher, "stage", "--home", home, runtime]);
    if (stage.exitCode !== 0) throw new Error(`stage failed: ${stage.stderr.toString()}`);
    return home;
  });

// Any of these on PATH records its call, so a test sees a lifecycle command reach a service manager.
const serviceManagers = ["launchctl", "systemctl", "reg"];

export const pathWithServiceManagers = (root: string) =>
  Effect.gen(function* () {
    for (const name of serviceManagers)
      yield* writeFile(
        `${root}/fake-bin/${name}`,
        `#!/bin/sh\necho "${name} $*" >> "${root}/service-calls"\n`,
      );
    Bun.spawnSync(["chmod", "+x", ...serviceManagers.map((name) => `${root}/fake-bin/${name}`)]);
    return `${root}/fake-bin:${Bun.env.PATH ?? ""}`;
  });

export const pico = (
  binaries: Built,
  root: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) => finished({ runtime: [binaries.pico], args, root, env });

export const launcherStatus = (binaries: Built, home: string) => {
  const run = Bun.spawnSync([binaries.launcher, "status", "--home", home]);
  return JSON.parse(run.stdout.toString()) as {
    readonly current: string | null;
    readonly staged: { readonly version: string; readonly attempts: number } | null;
    readonly running: string | null;
    readonly launcher: {
      readonly pid: number;
      readonly daemon: { readonly pid: number; readonly ready: boolean } | null;
      readonly stopping: boolean;
    } | null;
    readonly exited: { readonly pid: number; readonly code: number } | null;
  };
};

export const launchLog = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/state/launch.log`).text()).pipe(
    Effect.map((text) =>
      text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => line.replace(/^\S+ /u, "")),
    ),
  );

export const processesOf = (home: string) =>
  Bun.spawnSync(["ps", "-axo", "pid=,command="])
    .stdout.toString()
    .split("\n")
    .filter((line) => line.includes(home));

// Stops what a test left running for the home, the launcher first so it does not restart its daemon.
// A process listed a moment ago may have exited since, so ESRCH is no failure.
export const leftRunning = (binaries: Built, home: string) =>
  Effect.sync(() => {
    const killed = (pid: number) => {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if ((error as { code?: unknown }).code !== "ESRCH") throw error;
      }
    };
    const launcher = launcherStatus(binaries, home).launcher;
    if (launcher !== null) killed(launcher.pid);
    for (const line of processesOf(home)) killed(Number.parseInt(line, 10));
  });

export const withoutPids = (text: string, home: string) =>
  text.replaceAll(home, "<home>").replaceAll(/pid \d+/gu, "pid <pid>");

// A home installed in a temporary root, whose launcher and daemon the scope kills if they are left running.
export const homeWith = (build: Effect.Effect<Built>, daemon: Daemon = "plain") =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const binaries = yield* build;
    const home = yield* installed(root, binaries, daemon);
    yield* Effect.addFinalizer(() => leftRunning(binaries, home));
    return {
      root,
      home,
      binaries,
      run: (args: ReadonlyArray<string>, env?: Readonly<Record<string, string>>) =>
        pico(binaries, root, ["--home", home, ...args], env),
      status: () => launcherStatus(binaries, home),
    };
  });
