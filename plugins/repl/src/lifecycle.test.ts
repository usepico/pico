import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called } from "@usepico/models/testing";
import {
  ask,
  cell,
  fable,
  probePlugin,
  runEnds,
  runs,
  S1,
  tempDir,
  until,
  withKernel,
} from "../test/repl.ts";

const kernelMain = Bun.fileURLToPath(new URL("../kernel/main.ts", import.meta.url));

// The value a cell ends with is the line before its [ok].
const pidOf = (text: string) => Number(text.split("\n").at(-2));

const pidsOf = (text: string): ReadonlyArray<number> => JSON.parse(text.split("\n")[0] ?? "[]");

// Stands in for pico: starts a kernel with `argv`, gives it a cell, runs `then`, and exits.
const picoExiting = (dir: string, argv: string, code: string, then: string) =>
  `const kernel = Bun.spawn(${argv}, {
  stdio: ["ignore", "ignore", "ignore"],
  detached: true,
  serialization: "json",
  ipc: () => undefined,
});
await Bun.write("${dir}/kernel", String(kernel.pid));
kernel.send({ type: "cell", cell: 1, code: ${JSON.stringify(code)} });
${then}
process.exit(0);`;

const kernelArgv = `[process.execPath, ${JSON.stringify(kernelMain)}, String(process.pid)]`;

// A shell that waits until pico has exited and then turns into the kernel, keeping its pid and IPC channel.
const kernelArgvAfterPico = `["sh", "-c", 'while [ "$(ps -o ppid= -p $$ | tr -d " ")" = "$0" ]; do sleep 0.02; done; exec "$@"', String(process.pid), ...${kernelArgv}]`;

const picoExitingWhileCellComputes = (dir: string) =>
  picoExiting(
    dir,
    kernelArgv,
    `const sleeper = Bun.spawn(["sleep", "30"]);
await Bun.write("${dir}/pids", JSON.stringify([process.pid, sleeper.pid]));
while (true) {}`,
    `while (!(await Bun.file("${dir}/pids").exists())) await Bun.sleep(20);`,
  );

// The cell marks that it computes without yielding, so its kernel cannot see the IPC channel close.
const picoExitingBeforeKernelStarts = (dir: string) =>
  picoExiting(
    dir,
    kernelArgvAfterPico,
    `Bun.spawnSync(["touch", "${dir}/computing"]);
while (true) {}`,
    "",
  );

// Starts a stand-in pico, and kills it and its kernel's process group when the test ends.
const startPico = (dir: string, script: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* Effect.orDie(fs.writeFileString(`${dir}/pico.ts`, script));
    const pico = Bun.spawn([process.execPath, `${dir}/pico.ts`], { cwd: dir });
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        pico.kill("SIGKILL");
        yield* Effect.promise(() => pico.exited);
        const kernel = yield* Effect.option(fs.readFileString(`${dir}/kernel`));
        if (kernel._tag === "None") return;
        yield* Effect.sync(() => {
          try {
            process.kill(-Number(kernel.value), "SIGKILL");
          } catch {}
        });
      }),
    );
    return pico;
  });

describe("a session's kernel", () => {
  it.live(
    "is killed when the run whose cell awaits a tool call is interrupted, and the next cell lists the names it had",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const code = `await Bun.write("${dir}/pid", String(process.pid));
await tools.call("probe_hang", {})`;
        const { result } = yield* withKernel(
          dir,
          [[called("call_1", "repl", { code })]],
          [probe.definition],
          Effect.gen(function* () {
            yield* cell(S1, dir, "const before = 1");
            yield* ask(S1, dir, "等着");
            yield* Deferred.await(probe.hanging);
            const fs = yield* FileSystem.FileSystem;
            const pid = Number(yield* Effect.orDie(fs.readFileString(`${dir}/pid`)));
            const stopped = yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            const entries = yield* until(S1, runEnds(1));
            const alive = yield* runs(pid);
            const next = yield* cell(S1, dir, "typeof before");
            return { stopped: stopped._tag, end: entries.at(-1)?.data, alive, next };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result.stopped).toBe("Interrupted");
        expect(result.end).toMatchObject({ _tag: "Interrupted" });
        expect(result.alive).toBe(false);
        expect(result.next).toStrictEqual({
          failed: false,
          text: '[kernel restarted; these names from the previous kernel are gone: before]\n"undefined"\n[ok]',
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "is killed with the processes its cells started when its session is archived, and when it is deleted, and every kernel is killed when pico stops",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            const [first = 0, sleeper = 0] = pidsOf(
              (yield* cell(
                S1,
                dir,
                'const sleeper = Bun.spawn(["sleep", "30"]); console.log(JSON.stringify([process.pid, sleeper.pid]))',
              )).text,
            );
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const archived = (yield* runs(first)) || (yield* runs(sleeper));
            const second = pidOf((yield* cell(S1, dir, "process.pid")).text);
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            const deleted = yield* runs(second);
            const third = pidOf((yield* cell(S1, dir, "process.pid")).text);
            return { pids: [first, second, third], archived, deleted };
          }),
        );
        expect(result.pids.every(Number.isInteger)).toBe(true);
        expect(new Set(result.pids).size).toBe(3);
        expect(result.archived).toBe(false);
        expect(result.deleted).toBe(false);
        expect(yield* runs(result.pids[2] ?? 0)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.live(
    "is not started again by a cell that waited for its turn when the session was archived",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            const first = yield* Effect.forkChild(
              cell(S1, dir, 'await tools.call("probe_hang", {})'),
            );
            yield* Deferred.await(probe.hanging);
            const queued = yield* Effect.forkChild(
              cell(S1, dir, `await Bun.write("${dir}/queued", "ran"); process.pid`),
            );
            // Lets the queued cell's call reach pico/repl and wait for the first cell.
            yield* Effect.sleep(Duration.millis(200));
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const fs = yield* FileSystem.FileSystem;
            return {
              first: (yield* Fiber.join(first)).failed,
              queued: yield* Fiber.join(queued),
              ran: yield* Effect.orDie(fs.exists(`${dir}/queued`)),
            };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result).toStrictEqual({
          first: true,
          queued: {
            failed: true,
            text: "the session was archived or deleted while this cell waited for the cell before it, so this cell did not run",
          },
          ran: false,
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "started for a session deleted and used again is left running when a cell of the deleted session ends",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            // The process holds the old kernel's output open, so its cell ends two seconds after
            // its kernel, when the new kernel runs.
            const old = yield* Effect.forkChild(
              cell(
                S1,
                dir,
                `const held = Bun.spawn(["sleep", "30"], { stdout: "inherit", stderr: "inherit", detached: true });
await Bun.write("${dir}/held", String(held.pid));
await tools.call("probe_hold", {})`,
              ),
            );
            yield* Deferred.await(probe.holding);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            const fresh = pidOf((yield* cell(S1, dir, "const kept = 1; process.pid")).text);
            yield* Deferred.succeed(probe.released, undefined);
            const ended = yield* Fiber.join(old);
            const fs = yield* FileSystem.FileSystem;
            process.kill(Number(yield* Effect.orDie(fs.readFileString(`${dir}/held`))));
            return {
              old: ended.failed,
              alive: yield* runs(fresh),
              next: yield* cell(S1, dir, "typeof kept"),
            };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result).toStrictEqual({
          old: true,
          alive: true,
          next: { failed: false, text: '"number"\n[ok]' },
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "is not stopped by a cell sent with reset: true that waited for its turn while its session was deleted and used again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            const old = yield* Effect.forkChild(
              cell(S1, dir, 'await tools.call("probe_hold", {})'),
            );
            yield* Deferred.await(probe.holding);
            const queued = yield* Effect.forkChild(cell(S1, dir, "1", { reset: true }));
            // Lets the queued cell's call reach pico/repl and wait for the cell before it.
            yield* Effect.sleep(Duration.millis(200));
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            const fresh = pidOf((yield* cell(S1, dir, "const kept = 1; process.pid")).text);
            yield* Deferred.succeed(probe.released, undefined);
            yield* Fiber.join(old);
            return {
              queued: yield* Fiber.join(queued),
              alive: yield* runs(fresh),
              next: yield* cell(S1, dir, "typeof kept"),
            };
          }),
        );
        expect(result).toStrictEqual({
          queued: {
            failed: true,
            text: "the session was archived or deleted while this cell waited for the cell before it, so this cell did not run",
          },
          alive: true,
          next: { failed: false, text: '"number"\n[ok]' },
        });
      }).pipe(Effect.scoped),
  );

  const spinsBesideHold = (dir: string) => `await Bun.write("${dir}/pid", String(process.pid));
tools.call("probe_hold", {});
while (true) {}`;

  it.live(
    "is killed when its cell times out while a tool call the cell started ignores the interruption",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const timing = yield* Effect.forkChild(
              cell(S1, dir, spinsBesideHold(dir), { timeout: 1 }),
            );
            yield* Deferred.await(probe.holding);
            const pid = Number(yield* Effect.orDie(fs.readFileString(`${dir}/pid`)));
            // The cell times out a second after it starts; runs waits up to 2 seconds more.
            const alive = yield* runs(pid);
            yield* Deferred.succeed(probe.released, undefined);
            return { alive, ended: yield* Fiber.join(timing) };
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result).toStrictEqual({
          alive: false,
          ended: {
            failed: true,
            text: "[timed out after 1s of kernel compute; the kernel was killed and the next cell starts a new one]",
          },
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "is killed when its cell is interrupted while a tool call the cell started ignores the interruption",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const spinning = yield* Effect.forkChild(cell(S1, dir, spinsBesideHold(dir)));
            yield* Deferred.await(probe.holding);
            const pid = Number(yield* Effect.orDie(fs.readFileString(`${dir}/pid`)));
            const stopping = yield* Effect.forkChild(Fiber.interrupt(spinning));
            const alive = yield* runs(pid);
            yield* Deferred.succeed(probe.released, undefined);
            yield* Fiber.join(stopping);
            return alive;
          }).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(result).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.live(
    "kills the processes its cells started and exits when pico goes away without stopping it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const fs = yield* FileSystem.FileSystem;
        const kernel = Bun.spawn([process.execPath, kernelMain, String(process.pid)], {
          cwd: dir,
          stdio: ["ignore", "ignore", "ignore"],
          detached: true,
          serialization: "json",
          ipc: () => undefined,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => kernel.kill("SIGKILL")));
        kernel.send({
          type: "cell",
          cell: 1,
          code: `const sleeper = Bun.spawn(["sleep", "30"]); await Bun.write("${dir}/sleeper", String(sleeper.pid))`,
        });
        const sleeper = yield* Effect.gen(function* () {
          for (;;) {
            const read = yield* Effect.option(fs.readFileString(`${dir}/sleeper`));
            if (read._tag === "Some" && read.value !== "") return Number(read.value);
            yield* Effect.sleep(Duration.millis(50));
          }
        });
        kernel.disconnect();
        const exited = yield* Effect.promise(() => kernel.exited);
        const alive = yield* runs(sleeper);
        if (alive) process.kill(sleeper, "SIGKILL");
        expect({ exited: exited !== undefined, alive }).toStrictEqual({
          exited: true,
          alive: false,
        });
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );

  it.live(
    "kills itself and the processes its cells started when pico exits while a cell computes",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const fs = yield* FileSystem.FileSystem;
        const pico = yield* startPico(dir, picoExitingWhileCellComputes(dir));
        yield* Effect.promise(() => pico.exited);
        const pids = pidsOf(yield* Effect.orDie(fs.readFileString(`${dir}/pids`)));
        const alive = yield* Effect.forEach(pids, runs);
        pids.forEach((pid, at) => alive[at] === true && process.kill(pid, "SIGKILL"));
        expect(alive).toStrictEqual([false, false]);
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );

  it.live(
    "kills itself when pico exits before the kernel has started, while its first cell computes",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const fs = yield* FileSystem.FileSystem;
        yield* startPico(dir, picoExitingBeforeKernelStarts(dir));
        while (!(yield* Effect.orDie(fs.exists(`${dir}/computing`))))
          yield* Effect.sleep(Duration.millis(20));
        const kernel = Number(yield* Effect.orDie(fs.readFileString(`${dir}/kernel`)));
        // A kernel that never dies fails on the test's timeout.
        while (yield* runs(kernel));
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});
