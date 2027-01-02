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
    readonly staged: {
      readonly version: string;
      readonly failures: ReadonlyArray<{ readonly restricted: boolean; readonly ended: string }>;
    } | null;
    readonly running: string | null;
    readonly launcher: {
      readonly pid: number;
      readonly daemon: { readonly pid: number; readonly ready: boolean } | null;
      readonly failures: ReadonlyArray<{ readonly restricted: boolean; readonly ended: string }>;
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

export const killProcessesOf = (home: string) => {
  for (const line of processesOf(home)) {
    try {
      process.kill(Number(line.trim().split(/\s+/u)[0]), "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
};

// `usepico start` detaches the launcher, so no parent pid ties it to the test. A detached sh holds the read end of a
// pipe only the test process holds, so EOF means the test process is gone however it went. It kills the launcher
// first so it cannot restart its daemon, and keeps looking for 1 s after EOF for a start still on its way. The
// home goes in by environment so processesOf(home) does not list the sh.
const ownerScript = `IFS= read -r mode
need=5
[ "$mode" = end ] && need=1
quiet=0
tries=0
while [ $quiet -lt $need ] && [ $tries -lt 100 ]; do
  pids=$(ps -axww -o pid=,command= | awk 'index($0, ENVIRON["TEST_HOME"]) { if ($0 ~ /pico-launcher/) first = first " " $1; else rest = rest " " $1 } END { print first rest }')
  if [ -n "$pids" ]; then kill -9 $pids 2>/dev/null; quiet=0; else quiet=$((quiet + 1)); fi
  [ "$mode" = end ] || sleep 0.2
  tries=$((tries + 1))
done
`;

export const ownsHome = (home: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = Bun.spawn(["/bin/sh", "-c", ownerScript], {
        detached: true,
        stdin: "pipe",
        stdout: "ignore",
        stderr: "ignore",
        env: { PATH: Bun.env.PATH ?? "", TEST_HOME: home },
      });
      let ended: Promise<unknown> | undefined;
      const end = Effect.promise(() => {
        ended ??= (async () => {
          await child.stdin.write("end\n");
          await child.stdin.end();
          await child.exited;
        })();
        return ended;
      });
      return { end };
    }),
    ({ end }) => end,
  );

export const withoutPids = (text: string, home: string) =>
  text.replaceAll(home, "<home>").replaceAll(/pid \d+/gu, "pid <pid>");

export const homeWith = (build: Effect.Effect<Built>, daemon: Daemon = "plain", release?: string) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const binaries = yield* build;
    yield* ownsHome(`${root}/home`);
    const home = yield* installed(root, binaries, daemon, release);
    return {
      root,
      home,
      binaries,
      run: (args: ReadonlyArray<string>, env?: Readonly<Record<string, string>>) =>
        pico(binaries, root, ["--home", home, ...args], env),
      status: () => launcherStatus(binaries, home),
    };
  });
