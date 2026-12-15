import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  clientOf,
  finished,
  notRunning,
  removed,
  serverFile,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { withFirstParty } from "../test/first-party.ts";

const listed = { _tag: "Success", output: [] };
const restarting = { _tag: "Success", output: { _tag: "Restarting" } };

const called = (home: string, action: string) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, {})).pipe(Effect.scoped);

const exitOf = (daemon: { readonly exited: Effect.Effect<number> }) =>
  Effect.timeout(daemon.exited, "10 seconds");

// Opening a FIFO to write returns once a reader has opened it, and while the writer stays open the
// reader's read waits.
const readerOf = (fifo: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.open(fifo, { flag: "w" })).pipe(
    Effect.timeout("30 seconds"),
    Effect.provide(BunFileSystem.layer),
  );

// Shut down as on SIGTERM: server.json gone, the home lock free for the next daemon.
const shutDown = (root: string, home: string) =>
  Effect.gen(function* () {
    expect((yield* notRunning(home)).reason).toStrictEqual({
      _tag: "NoServerFile",
      file: serverFile(home),
    });
    const next = yield* spawned({ args: ["--home", home, "daemon"], root });
    yield* next.ready;
    expect(yield* called(home, "pico/transcript/list")).toStrictEqual(listed);
  });

describe("pico-runtime daemon stops", () => {
  it.live(
    "on pico/daemon/restart: answers Restarting, then shuts down as on SIGTERM and exits 3",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        expect(yield* called(home, "pico/daemon/restart")).toStrictEqual(restarting);
        expect(yield* exitOf(daemon)).toBe(3);
        expect(daemon.stderr()).not.toContain("pico-daemon:");
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "once when two clients call pico/daemon/restart together: one answers Restarting, the other Restarting or ends with the shutdown, and the daemon exits 3",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        const clients = yield* Effect.all([clientOf(home), clientOf(home)], { concurrency: 2 });
        const answers = yield* Effect.forEach(
          clients,
          (client) =>
            client.call("pico/daemon/restart", {}).pipe(
              Effect.map((answer) =>
                answer._tag === "Success" ? answer : { _tag: answer._tag, code: answer.code },
              ),
              Effect.catchTag("Disconnected", () => Effect.succeed({ _tag: "Disconnected" })),
            ),
          { concurrency: 2 },
        );
        expect(answers).toContainEqual(restarting);
        for (const answer of answers)
          expect([
            restarting,
            { _tag: "Failure", code: "interrupted" },
            { _tag: "Disconnected" },
          ]).toContainEqual(answer);
        expect(yield* exitOf(daemon)).toBe(3);
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "when the stdin of the launcher that PICO_LAUNCHER_PID names as its parent ends: shuts down as on SIGTERM and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "pipe",
          env: { PICO_LAUNCHER_PID: String(process.pid) },
        });
        yield* daemon.ready;
        expect(yield* called(home, "pico/transcript/list")).toStrictEqual(listed);
        yield* daemon.closeStdin;
        expect(yield* exitOf(daemon)).toBe(0);
        expect(daemon.stderr()).not.toContain("pico-daemon:");
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "when the stdin of the launcher that PICO_LAUNCHER_PID names as its parent ends while the boot waits on a read: stops the boot, frees the home and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const picoToml = `${home}/user/pico.toml`;
        yield* writeFile(`${home}/user/.keep`, "");
        Bun.spawnSync(["mkfifo", picoToml]);
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "pipe",
          env: { PICO_LAUNCHER_PID: String(process.pid) },
        });
        yield* readerOf(picoToml);
        expect((yield* finished({ args: ["--home", home, "daemon"], root })).code).toBe(75);
        expect(daemon.stdout()).not.toContain("pico-daemon ready");
        yield* daemon.closeStdin;
        expect(yield* exitOf(daemon)).toBe(0);
        expect(daemon.stdout()).not.toContain("pico-daemon ready");
        yield* removed(picoToml);
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "when PICO_LAUNCHER_PID names a launcher that died before the daemon started and its stdin ends: shuts down as on SIGTERM and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const launcher = Bun.spawn(["true"]);
        yield* Effect.promise(() => launcher.exited);
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "/dev/null",
          env: { PICO_LAUNCHER_PID: String(launcher.pid) },
        });
        expect(yield* exitOf(daemon)).toBe(0);
        expect(daemon.stderr()).not.toContain("pico-daemon:");
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "when PICO_LAUNCHER_PID names a launcher that died but was not reaped yet and its stdin ends: shuts down as on SIGTERM and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        // perl forks a child that exits at once, and never reaps it. It resets SIGCHLD first: a
        // runner that ignores SIGCHLD passes that on, and the kernel then reaps every child itself.
        const parent = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.spawn(
              [
                "perl",
                "-e",
                '$SIG{CHLD} = "DEFAULT"; $| = 1; my $pid = fork // die; exit 0 unless $pid; print "$pid\\n"; sleep 60',
              ],
              { stdout: "pipe" },
            ),
          ),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const chunk = yield* Effect.promise(() => parent.stdout.getReader().read());
        const launcher = new TextDecoder().decode(chunk.value).trim();
        const state = () => Bun.spawnSync(["ps", "-o", "stat=", "-p", launcher]).stdout.toString();
        while (!state().trim().startsWith("Z")) yield* Effect.sleep("10 millis");
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "/dev/null",
          env: { PICO_LAUNCHER_PID: launcher },
        });
        expect(yield* exitOf(daemon)).toBe(0);
        expect(daemon.stderr()).not.toContain("pico-daemon:");
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "never on the end of its stdin when no launcher started it: with stdin from /dev/null, with stdin closed, with a PICO_LAUNCHER_PID it may not signal, or with one it inherited from a live process other than its parent, even after that process dies",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const other = yield* Effect.acquireRelease(
          Effect.sync(() => Bun.spawn(["sleep", "60"])),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const cases = [
          { stdin: "/dev/null", env: {} },
          { stdin: "closed", env: {} },
          { stdin: "closed", env: { PICO_LAUNCHER_PID: "1" } },
          { stdin: "pipe", env: { PICO_LAUNCHER_PID: String(other.pid) } },
        ] as const;
        const daemons = yield* Effect.forEach(cases, ({ stdin, env }, index) =>
          Effect.gen(function* () {
            const home = `${root}/home-${index}`;
            yield* withFirstParty(home);
            const daemon = yield* spawned({ args: ["--home", home, "daemon"], root, stdin, env });
            yield* daemon.ready;
            return { home, daemon };
          }),
        );
        other.kill("SIGKILL");
        yield* Effect.promise(() => other.exited);
        yield* Effect.forEach(daemons, ({ daemon }) => daemon.closeStdin);
        yield* Effect.sleep("1 second");
        for (const { home, daemon } of daemons) {
          expect(yield* called(home, "pico/transcript/list")).toStrictEqual(listed);
          expect(daemon.exitCode()).toBe(null);
        }
      }),
    60_000,
  );
});
