import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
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
  started,
  tempDir,
} from "../test/shell.ts";

const { archive } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const run = ShellApi.actions.run;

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

  it.live("a command that starts after the delete began fails and leaves no directory", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(S1, cwd);
          yield* Actions.call(archive, { session: S1, archived: true });
          yield* Actions.call(remove, { session: S1 });
          const late = yield* Effect.flip(
            Effect.andThen(
              Actions.call(run, { command: "echo late", cwd, session: S1 }),
              Effect.die("the command ran"),
            ),
          );
          return {
            late: late.reason.message,
            directory: yield* fileExists(`${dir}/shell/${S1}`),
          };
        }),
      );
      expect(seen).toStrictEqual({ late: "the session is being deleted", directory: false });
    }).pipe(Effect.scoped),
  );
});

describe("a delete after a restart", () => {
  it.live(
    "finishes a delete whose commands were stopped but whose directory was not removed, and stops the watch on the command, which waits for pico/jobs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const models = yield* scriptedModels;
        const command = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: withChild }));
            const [found] = yield* commandsOf(dir, S1, 1);
            yield* polled(
              Effect.map(groupPids(found?.pgid ?? 0), (pids) =>
                pids.length >= 3 ? found : undefined,
              ),
            );
            return found;
          }),
        );
        // The daemon stopped, leaving the command running; a first delete stopped it and went down
        // before it removed the directory.
        process.kill(-(command?.pgid ?? 0), "SIGKILL");
        yield* groupEnded(command?.pgid ?? 0);
        let entered = false;
        let interrupted = false;
        const hanging: typeof jobs = {
          ...jobs,
          setup: () =>
            Effect.map(jobs.setup(), (handlers) => ({
              ...handlers,
              start: {
                run: () =>
                  Effect.andThen(
                    Effect.sync(() => {
                      entered = true;
                    }),
                    Effect.never,
                  ).pipe(
                    Effect.onInterrupt(() =>
                      Effect.sync(() => {
                        interrupted = true;
                      }),
                    ),
                  ),
              },
            })),
        };
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* polled(Effect.sync(() => (entered ? true : undefined)));
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(remove, { session: S1 });
            return {
              deleted,
              directory: yield* fileExists(`${dir}/shell/${S1}`),
              markers: yield* markers(dir, [command ?? { path: "" }]),
              watching: !interrupted,
            };
          }),
          { jobs: hanging },
        );
        expect(seen).toStrictEqual({
          deleted: { _tag: "Deleted" },
          directory: false,
          markers: [false],
          watching: false,
        });
      }).pipe(Effect.scoped),
  );
});
