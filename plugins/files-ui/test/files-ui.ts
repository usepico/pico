import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { filesUi } from "@usepico/files-ui";
import { FilesUiApi } from "@usepico/files-ui/api";
import { system, type Watcher } from "@usepico/files-ui/testing";
import ui from "@usepico/ui";

export interface Place {
  readonly dir: string;
  readonly home: string;
}

const realLooks = { ...system.looks };

// Streams look at their path again every few seconds, which would let a test that waits for a system event pass without one. Tests turn the look on with looksEvery.
export const looksEvery = (looks: typeof system.looks) =>
  Effect.acquireRelease(
    Effect.sync(() => void (system.looks = looks)),
    () => Effect.sync(() => void (system.looks = { file: 1e9, folder: 1e9 })),
  );

export const realLooksEvery = looksEvery(realLooks);

// A kernel with pico/files-ui, whose home folder is dir/home, and a script that gets both folders. Streams look again only when the system reports a change.
export const withFilesUi = <A>(script: (place: Place) => Script<A>) =>
  Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => void (system.looks = { file: 1e9, folder: 1e9 })),
      () => Effect.sync(() => void (system.looks = realLooks)),
    );
    const dir = yield* tempDir;
    const home = `${dir}/home`;
    yield* Effect.promise(() => Bun.write(`${home}/.keep`, ""));
    return yield* withKernel(
      [
        ["ui", ui],
        ["files-ui", filesUi],
      ],
      script({ dir, home }),
      {
        dir,
        homedir: home,
      },
    );
  });

// The items of a stream as they arrive, and a wait until one of them holds, in real time.
const collected = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.gen(function* () {
    const items: Array<A> = [];
    const failures: Array<E> = [];
    const fiber = yield* Effect.forkScoped(
      Stream.runForEach(stream, (item) => Effect.sync(() => void items.push(item))).pipe(
        Effect.catch((failed) => Effect.sync(() => void failures.push(failed))),
      ),
    );
    yield* Effect.addFinalizer(() => Fiber.interrupt(fiber));
    const next = (from: number, within: Duration.Input, holds: (item: A) => boolean) =>
      Effect.gen(function* () {
        const until = Date.now() + Duration.toMillis(Duration.fromInputUnsafe(within));
        for (;;) {
          const found = items.slice(from).find(holds);
          if (found !== undefined) return found;
          if (Date.now() > until)
            return yield* Effect.die(
              new Error(
                `no item held within ${Duration.format(Duration.fromInputUnsafe(within))}; got ${Formatter.format(items.slice(from))}`,
              ),
            );
          yield* Effect.sleep("10 millis");
        }
      });
    return { items, failures, next };
  });

export const watched = (path: string) =>
  Effect.flatMap(Actions.subscribe(FilesUiApi.actions.watch, { path }), collected);

export const listed = (path: string) =>
  Effect.flatMap(Actions.subscribe(FilesUiApi.actions.list, { path }), collected);

// Doubles for the system calls the plugin watches and reads folders with, recording the watchers it opens and not yet closed.
export const seen = {
  live: new Set<Watcher>(),
  readdirs: [] as Array<string>,
  opened: [] as Array<string>,
  failing: false,
  throwOnce: false,
  deafMs: 0,
  only: undefined as undefined | string,
  lastOpen: 0,
  beforeWatch: undefined as undefined | (() => void),
  afterReaddir: undefined as undefined | ((path: string) => Promise<void>),
  listeners: [] as Array<(...rest: Array<unknown>) => void>,
};

export const recording = Effect.acquireRelease(
  Effect.sync(() => {
    const { watch, readdir } = system;
    seen.live.clear();
    seen.readdirs.length = 0;
    seen.opened.length = 0;
    seen.failing = false;
    seen.throwOnce = false;
    seen.beforeWatch = undefined;
    seen.deafMs = 0;
    seen.only = undefined;
    seen.afterReaddir = undefined;
    seen.listeners.length = 0;
    system.watch = ((...args: Parameters<typeof watch>) => {
      const before = seen.beforeWatch;
      seen.beforeWatch = undefined;
      before?.();
      const once = seen.throwOnce;
      seen.throwOnce = false;
      if (seen.failing || once)
        throw Object.assign(new Error("ENOSPC: no watches left"), { code: "ENOSPC" });
      seen.opened.push(String(args[0]));
      // @effect-diagnostics-next-line globalDate:off -- the double stands in for a system call, outside any Effect
      seen.lastOpen = Date.now();
      const [path, options, listener] = args as unknown as [
        string,
        object,
        (...rest: Array<unknown>) => void,
      ];
      const watcher = (watch as (...rest: Array<unknown>) => Watcher)(
        path,
        options,
        (...rest: Array<unknown>) => {
          // @effect-diagnostics-next-line globalDate:off -- the double stands in for a system call, outside any Effect
          const deaf = Date.now() < seen.lastOpen + seen.deafMs;
          if (!deaf && (seen.only === undefined || rest[1] === seen.only)) listener(...rest);
        },
      );
      seen.listeners.push(listener);
      seen.live.add(watcher);
      Object.assign(watcher, { dir: String(args[0]) });
      const close = watcher.close.bind(watcher);
      watcher.close = () => {
        seen.live.delete(watcher);
        close();
      };
      return watcher;
    }) as typeof watch;
    system.readdir = ((path: string, ...rest: Array<never>) => {
      seen.readdirs.push(String(path));
      const names = (readdir as (...args: Array<unknown>) => Promise<unknown>)(path, ...rest);
      const after = seen.afterReaddir;
      seen.afterReaddir = undefined;
      return after === undefined
        ? names
        : names.then(async (read) => (await after(String(path)), read));
    }) as typeof readdir;
    return { watch, readdir };
  }),
  (real) =>
    Effect.sync(() => {
      Object.assign(system, real);
      seen.failing = false;
    }),
);
