import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import { ShellApi } from "@usepico/shell/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  create,
  fileExists,
  groupEnded,
  groupPids,
  killedAtEnd,
  polled,
  S1,
  S2,
  scriptedModels,
  type ScriptedModels,
  started,
  tempDir,
  warningsRecorded,
} from "../test/shell.ts";

const { archive } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const run = ShellApi.actions.run;

const onDisk = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
const chmod = (path: string, mode: number) => onDisk((fs) => fs.chmod(path, mode));
const removeFile = (path: string) => onDisk((fs) => fs.remove(path));
const writeText = (path: string, text: string) => onDisk((fs) => fs.writeFileString(path, text));

// A command that leaves a child process running, which a test finds in the process group.
const withChild = "sleep 600 & wait";

const running = (cwd: string, session: SessionId, command = withChild) =>
  Effect.forkChild(Actions.call(run, { command, cwd, session }));

const commandsOf = (dir: string, session: SessionId, count: number) =>
  polled(
    Effect.map(commandDirs(dir), (all) => {
      const found = all.filter(({ path }) => path.includes(`/shell/${session}/`));
      return found.length === count ? found : undefined;
    }),
  );

const markers = (dir: string, paths: ReadonlyArray<{ readonly path: string }>) =>
  Effect.forEach(paths, ({ path }) => fileExists(`${dir}/shell/live/${path.split("/").at(-1)}`));

describe("deleting a session", () => {
  it.live(
    "stops its unfinished command and the command's child, and removes its output directory and live markers, and leaves another session's output and running command alone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* create(S2, cwd);
            yield* Actions.call(run, { command: "echo old", cwd, session: S1 });
            const other = yield* running(cwd, S2);
            const ours = yield* running(cwd, S1);
            const [theirs] = yield* commandsOf(dir, S2, 1);
            const both = yield* polled(
              Effect.map(commandsOf(dir, S1, 2), (found) =>
                found.every(({ pid }) => pid > 0) ? found : undefined,
              ),
            );
            const live = both.find(({ command }) => command === withChild);
            yield* polled(
              Effect.map(groupPids(live?.pgid ?? 0), (pids) =>
                pids.length >= 3 ? true : undefined,
              ),
            );
            yield* Actions.call(archive, { session: S1, archived: true });
            const before = yield* fileExists(both[0]?.path ?? "");
            const deleted = yield* Actions.call(remove, { session: S1 });
            yield* groupEnded(live?.pgid ?? 0);
            yield* Effect.sleep("500 millis");
            const result = {
              before,
              deleted,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
              markers: yield* markers(dir, both),
              otherDirectory: yield* fileExists(theirs?.path ?? ""),
              otherAlive: (yield* groupPids(theirs?.pgid ?? 0)).length >= 3,
              otherMarkers: yield* markers(dir, [theirs ?? { path: "" }]),
            };
            yield* Fiber.interrupt(other);
            yield* Fiber.interrupt(ours);
            return result;
          }),
        );
        expect(seen).toStrictEqual({
          before: true,
          deleted: { _tag: "Deleted" },
          directory: false,
          markers: [false, false],
          otherDirectory: true,
          otherAlive: true,
          otherMarkers: [true],
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "archiving alone keeps the output directory of a finished command, and deleting a session that never ran a command answers Deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* create(S2, cwd);
            yield* Actions.call(run, { command: "echo old", cwd, session: S1 });
            yield* Actions.call(archive, { session: S1, archived: true });
            const kept = yield* fileExists(`${dir}/shell/${S1}`);
            yield* Actions.call(archive, { session: S2, archived: true });
            return { kept, deleted: yield* Actions.call(remove, { session: S2 }) };
          }),
        );
        expect(seen).toStrictEqual({ kept: true, deleted: { _tag: "Deleted" } });
      }).pipe(Effect.scoped),
  );

  it.live(
    "while a delete waits on a stuck command, another session's and a sessionless command run, and a command in the deleted session is refused and leaves no directory",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* create(S2, cwd);
            const ours = yield* running(cwd, S1);
            const [stuck] = yield* commandsOf(dir, S1, 1);
            process.kill(stuck?.pid ?? 0, "SIGSTOP");
            yield* Actions.call(archive, { session: S1, archived: true });
            let deleteEnded = false;
            const deleting = yield* Effect.forkChild(
              Effect.tap(Actions.call(remove, { session: S1 }), () =>
                Effect.sync(() => {
                  deleteEnded = true;
                }),
              ),
            );
            yield* Effect.sleep("300 millis");
            const other = yield* Actions.call(run, { command: "echo b", cwd, session: S2 });
            const without = yield* Actions.call(run, { command: "echo c", cwd });
            const endedEarly = deleteEnded;
            const refused = yield* Effect.flip(
              Effect.andThen(
                Actions.call(run, { command: "echo late", cwd, session: S1 }),
                Effect.die("the command ran"),
              ),
            );
            const deleted = yield* Fiber.join(deleting);
            yield* Fiber.interrupt(ours);
            return {
              other: other._tag,
              without: without._tag,
              endedEarly,
              refused: refused.reason.message,
              deleted,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
            };
          }),
        );
        expect(seen).toStrictEqual({
          other: "Done",
          without: "Done",
          endedEarly: false,
          refused: "the command did not start: its session was deleted",
          deleted: { _tag: "Deleted" },
          directory: false,
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "stops a command whose exit file is written and whose wrapper is still there, and whose live marker recovery removed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const ours = yield* running(cwd, S1);
            const [stuck] = yield* commandsOf(dir, S1, 1);
            yield* polled(
              Effect.map(groupPids(stuck?.pgid ?? 0), (pids) =>
                pids.length >= 3 ? true : undefined,
              ),
            );
            process.kill(stuck?.pid ?? 0, "SIGSTOP");
            yield* writeText(`${stuck?.path}/exit`, "killed cancelled\n");
            yield* removeFile(`${dir}/shell/live/${stuck?.path.split("/").at(-1)}`);
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(remove, { session: S1 });
            const left = yield* groupPids(stuck?.pgid ?? 0);
            yield* Fiber.interrupt(ours);
            return {
              deleted,
              left: left.length,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
            };
          }),
        );
        expect(seen).toStrictEqual({
          deleted: { _tag: "Deleted" },
          left: 0,
          directory: false,
        });
      }).pipe(Effect.scoped),
  );

  it.live("stops a command whose live marker cannot be read", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const ours = yield* running(cwd, S1);
          const [found] = yield* commandsOf(dir, S1, 1);
          yield* polled(
            Effect.map(groupPids(found?.pgid ?? 0), (pids) =>
              pids.length >= 3 ? true : undefined,
            ),
          );
          yield* chmod(`${dir}/shell/live/${found?.path.split("/").at(-1)}`, 0);
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          const left = yield* groupPids(found?.pgid ?? 0);
          yield* Fiber.interrupt(ours);
          return {
            deleted,
            left: left.length,
            directory: yield* fileExists(`${dir}/shell/${S1}`),
            markers: yield* markers(dir, [found ?? { path: "" }]),
          };
        }),
      );
      expect(seen).toStrictEqual({
        deleted: { _tag: "Deleted" },
        left: 0,
        directory: false,
        markers: [false],
      });
    }).pipe(Effect.scoped),
  );

  it.live("stops a command even when the reason for stopping it cannot be written", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const { warnings, layer } = warningsRecorded();
      const seen = yield* Effect.provide(
        asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const ours = yield* running(cwd, S1);
            const [found] = yield* commandsOf(dir, S1, 1);
            yield* polled(
              Effect.map(groupPids(found?.pgid ?? 0), (pids) =>
                pids.length >= 3 ? true : undefined,
              ),
            );
            yield* onDisk((fs) => fs.makeDirectory(`${found?.path}/stop`));
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(remove, { session: S1 });
            const left = yield* groupPids(found?.pgid ?? 0);
            yield* Fiber.interrupt(ours);
            return { deleted, left: left.length, job: found?.path.split("/").at(-1) };
          }),
        ),
        layer,
      );
      expect(seen).toMatchObject({ deleted: { _tag: "Deleted" }, left: 0 });
      expect(warnings).toContainEqual({
        text: "pico/shell could not record why a command was stopped",
        job: seen.job,
      });
    }).pipe(Effect.scoped),
  );

  it.live("stops a command whose whole directory is gone", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const ours = yield* running(cwd, S1);
          const [found] = yield* commandsOf(dir, S1, 1);
          if (found === undefined) throw new Error("no command directory was found");
          yield* polled(
            Effect.map(groupPids(found.pgid), (pids) => (pids.length >= 3 ? true : undefined)),
          );
          yield* onDisk((fs) => fs.remove(found?.path ?? "", { recursive: true }));
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          const left = yield* groupPids(found.pgid);
          yield* Fiber.interrupt(ours);
          return { deleted, left: left.length };
        }),
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, left: 0 });
    }).pipe(Effect.scoped),
  );

  it.live("lets the command clean up before it is killed", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const ours = yield* running(cwd, S1, `trap 'touch cleaned' TERM; ${withChild}`);
          const [found] = yield* commandsOf(dir, S1, 1);
          yield* polled(
            Effect.map(groupPids(found?.pgid ?? 0), (pids) =>
              pids.length >= 3 ? true : undefined,
            ),
          );
          yield* Actions.call(archive, { session: S1, archived: true });
          yield* Actions.call(remove, { session: S1 });
          const cleaned = yield* fileExists(`${cwd}/cleaned`);
          yield* Fiber.interrupt(ours);
          return cleaned;
        }),
      );
      expect(seen).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live(
    "refuses a command between the end of the shell's cleanup and the end of the delete",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const later = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* Actions.call(run, { command: "echo old", cwd, session: S1 });
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleting = yield* Effect.forkChild(Actions.call(remove, { session: S1 }));
            yield* Deferred.await(later);
            const refused = yield* Effect.flip(
              Effect.andThen(
                Actions.call(run, { command: "echo late", cwd, session: S1 }),
                Effect.die("the command ran"),
              ),
            );
            yield* Deferred.succeed(release, undefined);
            const deleted = yield* Fiber.join(deleting);
            return {
              refused: refused.reason.message,
              deleted,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
            };
          }),
          {
            handlers: Hooks.on(
              LoopApi.hooks.deleted,
              (value) =>
                Effect.andThen(
                  Deferred.succeed(later, undefined),
                  Effect.as(Deferred.await(release), value),
                ),
              { stage: "final" },
            ),
          },
        );
        expect(seen).toStrictEqual({
          refused: "the command did not start: its session was deleted",
          deleted: { _tag: "Deleted" },
          directory: false,
        });
      }).pipe(Effect.scoped),
  );

  it.live(
    "fails and keeps the session when its directory cannot be removed, still refuses commands, and a retry once it can answers Deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            yield* Actions.call(run, { command: "echo old", cwd, session: S1 });
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* chmod(`${dir}/shell`, 0o555);
            const failed = yield* Effect.exit(Actions.call(remove, { session: S1 })).pipe(
              Effect.ensuring(chmod(`${dir}/shell`, 0o755)),
            );
            const kept = yield* fileExists(`${dir}/shell/${S1}`);
            const refused = yield* Effect.flip(
              Effect.andThen(
                Actions.call(run, { command: "echo late", cwd, session: S1 }),
                Effect.die("the command ran"),
              ),
            );
            const retried = yield* Actions.call(remove, { session: S1 });
            return {
              failed: failed._tag,
              kept,
              refused: refused.reason.message,
              retried,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
            };
          }),
        );
        expect(seen).toStrictEqual({
          failed: "Failure",
          kept: true,
          refused: "the command did not start: its session was deleted",
          retried: { _tag: "Deleted" },
          directory: false,
        });
      }).pipe(Effect.scoped),
  );
});

const leftRunning = (dir: string, cwd: string, models: ScriptedModels) =>
  asUi(
    dir,
    models,
    Effect.gen(function* () {
      yield* started(cwd);
      yield* answer(models, calls("bash", { command: withChild }));
      const [found] = yield* commandsOf(dir, S1, 1);
      return yield* polled(
        Effect.map(groupPids(found?.pgid ?? 0), (pids) => (pids.length >= 3 ? found : undefined)),
      );
    }),
  );

const holdingStart = () => {
  const state = { entered: false, interrupted: false };
  const definition: typeof jobs = {
    ...jobs,
    setup: () =>
      Effect.map(jobs.setup(), (handlers) => ({
        ...handlers,
        start: {
          run: () =>
            Effect.andThen(
              Effect.sync(() => {
                state.entered = true;
              }),
              Effect.never,
            ).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  state.interrupted = true;
                }),
              ),
            ),
        },
      })),
  };
  return { definition, state };
};

describe("a delete after a restart", () => {
  it.live(
    "finishes a delete whose commands were stopped but whose directory was not removed, and stops the watch on the command, which waits for pico/jobs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const command = yield* leftRunning(dir, cwd, models);
        // A first delete stopped the command and went down before it removed the directory.
        process.kill(-(command?.pgid ?? 0), "SIGKILL");
        yield* groupEnded(command?.pgid ?? 0);
        const { definition, state } = holdingStart();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* polled(Effect.sync(() => (state.entered ? true : undefined)));
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(remove, { session: S1 });
            return {
              deleted,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
              markers: yield* markers(dir, [command ?? { path: "" }]),
              watching: !state.interrupted,
            };
          }),
          { jobs: definition },
        );
        expect(seen).toStrictEqual({
          deleted: { _tag: "Deleted" },
          directory: false,
          markers: [false],
          watching: false,
        });
      }).pipe(Effect.scoped),
  );

  it.live("stops what is left of a command whose wrapper is gone", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const command = yield* leftRunning(dir, cwd, models);
      process.kill(command?.pid ?? 0, "SIGKILL");
      const { definition, state } = holdingStart();
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* polled(Effect.sync(() => (state.entered ? true : undefined)));
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          return {
            deleted,
            left: (yield* groupPids(command?.pgid ?? 0)).length,
            directory: yield* fileExists(`${dir}/shell/${S1}`),
          };
        }),
        { jobs: definition },
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, left: 0, directory: false });
    }).pipe(Effect.scoped),
  );

  it.live("stops a command whose run is interrupted while it launches", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const delays = [0, 1, 2, 3, 4, 6, 8, 12];
          for (const delay of delays) {
            const call = yield* running(cwd, S1);
            yield* Effect.sleep(`${delay} millis`);
            yield* Fiber.interrupt(call);
          }
          yield* Effect.sleep("1 second");
          const left = yield* Effect.forEach(yield* commandDirs(dir), ({ pgid }) =>
            groupPids(pgid),
          );
          return left.flat().length;
        }),
      );
      expect(seen).toBe(0);
    }).pipe(Effect.scoped),
  );
});
