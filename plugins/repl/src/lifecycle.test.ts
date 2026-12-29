import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called } from "@usepico/pi-providers/testing";
import {
  ask,
  cell,
  exits,
  fable,
  probePlugin,
  readPid,
  runEnds,
  runs,
  S1,
  tempDir,
  until,
  withKernel,
  writeAtOnce,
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
${writeAtOnce(`${dir}/kernel`, "String(kernel.pid)")}
kernel.send({ type: "cell", cell: 1, code: ${JSON.stringify(code)} });
${then}
process.exit(0);`;

const kernelArgv = `[process.execPath, ${JSON.stringify(kernelMain)}, String(process.pid)]`;

// A shell that waits until pico has exited and then turns into the kernel, keeping its pid and IPC channel.
const kernelArgvAfterPico = `["sh", "-c", 'while kill -0 "$0" 2>/dev/null; do sleep 0.02; done; exec "$@"', String(process.pid), ...${kernelArgv}]`;

const picoExitingWhileCellComputes = (dir: string) =>
  picoExiting(
    dir,
    kernelArgv,
    `const sleeper = Bun.spawn(["sleep", "30"]);
${writeAtOnce(`${dir}/pids`, "JSON.stringify([process.pid, sleeper.pid])")}
while (true) {}`,
    `while (!(await Bun.file("${dir}/pids").exists())) await Bun.sleep(20);`,
  );

// The cell computes without yielding, so its kernel cannot see the IPC channel close.
const picoExitingBeforeKernelStarts = (dir: string) =>
  picoExiting(dir, kernelArgvAfterPico, "while (true) {}", "");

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
        const kernel = yield* Effect.exit(readPid(`${dir}/kernel`));
        if (Exit.isFailure(kernel)) return;
        yield* Effect.sync(() => {
          try {
            process.kill(-kernel.value, "SIGKILL");
          } catch {}
        });
      }),
    );
    return pico;
  });

describe("a session's kernel", () => {
  it.live(
    "is killed when the run whose cell awaits a tool call that ignores the interruption is interrupted, and the next cell lists the names it had",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const code = `await Bun.write("${dir}/pid", String(process.pid));
await tools.call("probe_hold", {})`;
        const { result } = yield* withKernel(
          dir,
          [[called("call_1", "repl", { code })]],
          [probe.definition],
          Effect.gen(function* () {
            yield* cell(S1, dir, "const before = 1");
            yield* ask(S1, dir, "等着");
            yield* Deferred.await(probe.holding);
            const pid = yield* readPid(`${dir}/pid`);
            const stopping = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.interrupt, { session: S1 }),
            );
            yield* exits(pid);
            yield* Deferred.succeed(probe.released, undefined);
            const stopped = yield* Fiber.join(stopping);
            const entries = yield* until(S1, runEnds(1));
            const next = yield* cell(S1, dir, "typeof before");
            return { stopped: stopped._tag, end: entries.at(-1)?.data, next };
          }).pipe(
            Effect.ensuring(Deferred.succeed(probe.released, undefined)),
            Effect.provide(BunFileSystem.layer),
          ),
        );
        expect(result.stopped).toBe("Interrupted");
        expect(result.end).toMatchObject({ _tag: "Interrupted" });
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
            yield* exits(first);
            yield* exits(sleeper);
            const second = pidOf((yield* cell(S1, dir, "process.pid")).text);
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            yield* exits(second);
            const third = pidOf((yield* cell(S1, dir, "process.pid")).text);
            return { pids: [first, second, third] };
          }),
        );
        expect(result.pids.every(Number.isInteger)).toBe(true);
        expect(new Set(result.pids).size).toBe(3);
        yield* exits(result.pids[2] ?? 0);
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
            process.kill(yield* readPid(`${dir}/held`));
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
    30_000,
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
    30_000,
  );

  it.live(
    "is killed when its cell times out after about that many seconds of compute beside a tool call it never awaits and that ignores the interruption, and the next cell lists the names it had",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const probe = yield* probePlugin;
        const { result } = yield* withKernel(
          dir,
          [],
          [probe.definition],
          Effect.gen(function* () {
            yield* cell(S1, dir, "const kept = 1");
            const timing = yield* Effect.forkChild(
              Effect.gen(function* () {
                const from = yield* Clock.currentTimeMillis;
                const spun = yield* cell(
                  S1,
                  dir,
                  `await Bun.write("${dir}/pid", String(process.pid));
tools.call("probe_hold", {});
while (true) {}`,
                  { timeout: 2 },
                );
                return { spun, took: (yield* Clock.currentTimeMillis) - from };
              }),
            );
            yield* Deferred.await(probe.holding);
            yield* exits(yield* readPid(`${dir}/pid`));
            yield* Deferred.succeed(probe.released, undefined);
            const { spun, took } = yield* Fiber.join(timing);
            return { spun, took, next: yield* cell(S1, dir, "typeof kept") };
          }).pipe(
            Effect.ensuring(Deferred.succeed(probe.released, undefined)),
            Effect.provide(BunFileSystem.layer),
          ),
        );
        expect(result.spun).toStrictEqual({
          failed: true,
          text: "[timed out after 2s of kernel compute; the kernel was killed and the next cell starts a new one]",
        });
        expect(result.took).toBeGreaterThanOrEqual(2000);
        expect(result.took).toBeLessThan(4000);
        expect(result.next).toStrictEqual({
          failed: false,
          text: '[kernel restarted; these names from the previous kernel are gone: kept]\n"undefined"\n[ok]',
        });
      }).pipe(Effect.scoped),
    30_000,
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
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            try {
              process.kill(-kernel.pid, "SIGKILL");
            } catch {}
          }),
        );
        kernel.send({
          type: "cell",
          cell: 1,
          code: `const sleeper = Bun.spawn(["sleep", "30"]);
${writeAtOnce(`${dir}/sleeper`, "String(sleeper.pid)")}`,
        });
        while (!(yield* Effect.orDie(fs.exists(`${dir}/sleeper`))))
          yield* Effect.sleep(Duration.millis(50));
        const sleeper = yield* readPid(`${dir}/sleeper`);
        kernel.disconnect();
        yield* Effect.promise(() => kernel.exited);
        yield* exits(sleeper);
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
        expect(pids).toHaveLength(2);
        yield* Effect.forEach(pids, exits);
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );

  it.live(
    "kills itself when pico exits before the kernel has started, while its first cell computes",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const pico = yield* startPico(dir, picoExitingBeforeKernelStarts(dir));
        yield* Effect.promise(() => pico.exited);
        yield* exits(yield* readPid(`${dir}/kernel`));
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
  );
});
