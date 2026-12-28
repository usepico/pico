import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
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

const listed = { _tag: "Success", output: [] };
const restarting = { _tag: "Success", output: { _tag: "Restarting" } };

const called = (home: string, action: string) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, {})).pipe(Effect.scoped);

// Opening a FIFO to write returns once a reader has opened it, and while the writer stays open the
// reader's read waits. A writer process opens it, so the wait ends when the daemon exits first and
// the test's scope can kill the writer.
const readerOf = (root: string, fifo: string, daemon: { readonly exitCode: () => number | null }) =>
  Effect.gen(function* () {
    const writer = yield* spawned({
      runtime: ["/bin/sh", "-c", 'exec 3>"$1"; echo open; exec cat', "sh"],
      args: [fifo],
      root,
      stdin: "pipe",
    });
    while (writer.stdout() === "" && daemon.exitCode() === null) yield* Effect.sleep("20 millis");
    if (writer.stdout() === "")
      return yield* Effect.die(`the daemon exited ${daemon.exitCode()} before it read ${fifo}`);
  });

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
    "on pico/daemon/restart, once though two clients call it together: one answers Restarting, the other Restarting or ends with the shutdown, then it shuts down as on SIGTERM and exits 3",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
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
        expect(yield* daemon.exited).toBe(3);
        expect(daemon.stderr()).not.toContain("pico-daemon:");
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "on pico/daemon/restart with a pico.toml that a start fails on: answers Refused with the file and the problem, keeps running and answering, and restarts once the file is fixed",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const file = `${home}/user/pico.toml`;
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        yield* writeFile(file, '[plugins."@usepico/profiles"]\nenabled = "true"\n');
        expect(yield* called(home, "pico/daemon/restart")).toStrictEqual({
          _tag: "Success",
          output: {
            _tag: "Refused",
            message: `${file}: [plugins."@usepico/profiles"]: enabled: invalid type: "true", expected a boolean. pico keeps running.`,
          },
        });
        yield* writeFile(file, "[plugins\n");
        expect(yield* called(home, "pico/daemon/restart")).toMatchObject({
          output: { _tag: "Refused", message: expect.stringContaining(`${file}: `) },
        });
        expect(daemon.exitCode()).toBeNull();
        expect(yield* called(home, "pico/transcript/list")).toStrictEqual(listed);
        yield* writeFile(file, "");
        expect(yield* called(home, "pico/daemon/restart")).toStrictEqual(restarting);
        expect(yield* daemon.exited).toBe(3);
      }),
    60_000,
  );

  it.live(
    "when the stdin of the launcher that PICO_LAUNCHER_PID names as its parent ends: shuts down as on SIGTERM and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "pipe",
          env: { PICO_LAUNCHER_PID: String(process.pid) },
        });
        yield* daemon.ready;
        expect(yield* called(home, "pico/transcript/list")).toStrictEqual(listed);
        yield* daemon.closeStdin;
        expect(yield* daemon.exited).toBe(0);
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
        const picoToml = `${home}/user/pico.toml`;
        yield* writeFile(`${home}/user/.keep`, "");
        Bun.spawnSync(["mkfifo", picoToml]);
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          stdin: "pipe",
          env: { PICO_LAUNCHER_PID: String(process.pid) },
        });
        yield* readerOf(root, picoToml, daemon);
        expect((yield* finished({ args: ["--home", home, "daemon"], root })).code).toBe(75);
        expect(daemon.stdout()).not.toContain("pico-daemon ready");
        yield* daemon.closeStdin;
        expect(yield* daemon.exited).toBe(0);
        expect(daemon.stdout()).not.toContain("pico-daemon ready");
        yield* removed(picoToml);
        yield* shutDown(root, home);
      }),
    60_000,
  );

  it.live(
    "when PICO_LAUNCHER_PID names a launcher that died before the daemon started, reaped or not yet, and its stdin ends: shuts down as on SIGTERM and exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const reaped = Bun.spawn(["true"]);
        yield* Effect.promise(() => reaped.exited);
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
        const zombie = new TextDecoder().decode(chunk.value).trim();
        const state = () => Bun.spawnSync(["ps", "-o", "stat=", "-p", zombie]).stdout.toString();
        while (!state().trim().startsWith("Z")) yield* Effect.sleep("10 millis");
        for (const launcher of [String(reaped.pid), zombie]) {
          const home = `${root}/home-${launcher}`;
          const daemon = yield* spawned({
            args: ["--home", home, "daemon"],
            root,
            stdin: "/dev/null",
            env: { PICO_LAUNCHER_PID: launcher },
          });
          expect(yield* daemon.exited).toBe(0);
          expect(daemon.stderr()).not.toContain("pico-daemon:");
          yield* shutDown(root, home);
        }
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
