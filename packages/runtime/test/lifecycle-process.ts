import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { finished, tempDir, writeFile } from "./runtime-process.ts";
import { type Built, builtFrom } from "./rust-binaries.ts";

const repo = `${import.meta.dirname}/../../..`;
const main = `${import.meta.dirname}/../src/main.ts`;

export const built = Effect.sync(() => builtFrom(repo));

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

// A release named dev whose pico-runtime runs this checkout's main.ts, with the arguments the launcher
// passes after the four that have Bun run the release's own.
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

// A built release is copied, since a stage moves the release it gets.
const installed = (root: string, binaries: Built, daemon: Daemon = "plain", built?: string) =>
  Effect.gen(function* () {
    const home = `${root}/home`;
    const release = `${root}/release`;
    const wait = daemons(root)[daemon];
    if (built === undefined) {
      yield* writeFile(
        `${release}/pico-runtime`,
        `#!/bin/sh\nshift 4\n${wait}exec "${process.execPath}" "${main}" "$@"\n`,
      );
      Bun.spawnSync(["chmod", "+x", `${release}/pico-runtime`]);
      // A release holds every plugin but pico/daemon, so a pico.toml table of one is a plugin that is installed.
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        for (const name of yield* fs.readDirectory(`${repo}/plugins`)) {
          const manifest = `${repo}/plugins/${name}/package.json`;
          if (!(yield* fs.exists(manifest))) continue;
          yield* fs.makeDirectory(`${release}/plugins/${name}`, { recursive: true });
          yield* fs.copyFile(manifest, `${release}/plugins/${name}/package.json`);
        }
      }).pipe(Effect.provide(BunFileSystem.layer));
    } else {
      const copy = Bun.spawnSync(["cp", "-R", built, release]);
      if (copy.exitCode !== 0) throw new Error(`copy failed: ${copy.stderr.toString()}`);
    }
    const stage = Bun.spawnSync([binaries.launcher, "stage", "--home", home, release]);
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

const launcherStatus = (binaries: Built, home: string) => {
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

export const homeWith = (build: Effect.Effect<Built>, daemon: Daemon = "plain", release?: string) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const binaries = yield* build;
    const home = yield* installed(root, binaries, daemon, release);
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
