import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called } from "../test/fake-anthropic.ts";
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

// The value a cell ends with is the line before its [ok].
const pidOf = (text: string) => Number(text.split("\n").at(-2));

const pidsOf = (text: string): ReadonlyArray<number> => JSON.parse(text.split("\n")[0] ?? "[]");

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
            const old = yield* Effect.forkChild(
              cell(S1, dir, 'await tools.call("probe_hold", {})'),
            );
            yield* Deferred.await(probe.holding);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            const fresh = pidOf((yield* cell(S1, dir, "const kept = 1; process.pid")).text);
            yield* Deferred.succeed(probe.released, undefined);
            const ended = yield* Fiber.join(old);
            return {
              old: ended.failed,
              alive: yield* runs(fresh),
              next: yield* cell(S1, dir, "typeof kept"),
            };
          }),
        );
        expect(result).toStrictEqual({
          old: true,
          alive: true,
          next: { failed: false, text: '"number"\n[ok]' },
        });
      }).pipe(Effect.scoped),
  );
});
