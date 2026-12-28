import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ShellApi } from "@usepico/shell/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  asUi,
  commandDirs,
  create,
  groupPids,
  killedAtEnd,
  polled,
  S1,
  S2,
  scriptedModels,
  tempDir,
} from "../test/shell.ts";

const { archive } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const run = ShellApi.actions.run;

const onDisk = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.flatMap(FileSystem.FileSystem, use).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

const running = (cwd: string, session: SessionId, command = "sleep 600 & wait") =>
  Effect.forkChild(Actions.call(run, { command, cwd, session }));

const commandsOf = (dir: string, session: SessionId, count: number) =>
  polled(
    Effect.map(commandDirs(dir), (all) => {
      const found = all.filter(({ path }) => path.includes(`/shell/${session}/`));
      return found.length === count ? found : undefined;
    }),
  );

describe("deleting a session finds only its own commands", () => {
  it.live("leaves a process that only names a command's output alone", () =>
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
          yield* Actions.call(run, { command: "echo old", cwd, session: S1 });
          const ours = yield* running(cwd, S1);
          const both = yield* commandsOf(dir, S1, 2);
          const watchers = yield* Effect.forEach(both, ({ path }) =>
            Effect.acquireRelease(
              Effect.sync(() =>
                Bun.spawn(["tail", "-f", `${path}/out`], {
                  detached: true,
                  stdio: ["ignore", "ignore", "ignore"],
                }),
              ),
              (watcher) => Effect.sync(() => watcher.kill("SIGKILL")),
            ),
          );
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          yield* Fiber.interrupt(ours);
          return {
            deleted,
            watchers: watchers.map(
              (watcher) => watcher.exitCode === null && watcher.signalCode === null,
            ),
          };
        }),
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, watchers: [true, true] });
    }).pipe(Effect.scoped),
  );

  it.live("leaves another command alone whose text names this command's wrapper", () =>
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
          const [mine] = yield* commandsOf(dir, S1, 1);
          const id = mine?.path.split("/").at(-1);
          const other = yield* running(cwd, S2, `sleep 600 & wait # pico-shell-${id} `);
          const [theirs] = yield* commandsOf(dir, S2, 1);
          yield* polled(
            Effect.map(groupPids(theirs?.pgid ?? 0), (pids) =>
              pids.length >= 3 ? true : undefined,
            ),
          );
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          const left = yield* groupPids(theirs?.pgid ?? 0);
          yield* Fiber.interrupt(ours);
          yield* Fiber.interrupt(other);
          return { deleted, theirsAlive: left.length >= 3 };
        }),
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, theirsAlive: true });
    }).pipe(Effect.scoped),
  );

  it.live("stops a command whose text names the wrapper of another command", () =>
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
          const ours = yield* running(cwd, S1, "sleep 600 & wait # pico-shell-other ");
          const [live] = yield* commandsOf(dir, S1, 1);
          yield* polled(
            Effect.map(groupPids(live?.pgid ?? 0), (pids) => (pids.length >= 3 ? true : undefined)),
          );
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          const left = yield* groupPids(live?.pgid ?? 0);
          yield* Fiber.interrupt(ours);
          return { deleted, left };
        }),
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, left: [] });
    }).pipe(Effect.scoped),
  );

  it.live("stops a command in a home whose path has non-ASCII characters", () =>
    Effect.gen(function* () {
      const base = yield* tempDir;
      const dir = `${base}/家`;
      yield* onDisk((fs) => fs.makeDirectory(dir, { recursive: true }));
      const cwd = yield* tempDir;
      yield* killedAtEnd(dir);
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          const ours = yield* running(cwd, S1);
          const [live] = yield* commandsOf(dir, S1, 1);
          yield* polled(
            Effect.map(groupPids(live?.pgid ?? 0), (pids) => (pids.length >= 3 ? true : undefined)),
          );
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          const left = yield* groupPids(live?.pgid ?? 0);
          yield* Fiber.interrupt(ours);
          return { deleted, left };
        }),
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, left: [] });
    }).pipe(Effect.scoped),
  );
});
