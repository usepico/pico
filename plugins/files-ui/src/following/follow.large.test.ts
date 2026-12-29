// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import type { Listing } from "@usepico/files-ui/api";
import { listed, watched, withFilesUi } from "../../test/files-ui.ts";
import { system, type Watcher } from "@usepico/files-ui/testing";

const seen = { live: new Set<Watcher>(), readdirs: [] as Array<string> };

const recording = Effect.acquireRelease(
  Effect.sync(() => {
    const { watch, readdir } = system;
    seen.live.clear();
    seen.readdirs.length = 0;
    system.watch = ((...args: Parameters<typeof watch>) => {
      const watcher = watch(...args);
      seen.live.add(watcher);
      const close = watcher.close.bind(watcher);
      watcher.close = () => {
        seen.live.delete(watcher);
        close();
      };
      return watcher;
    }) as typeof watch;
    system.readdir = ((path: string, ...rest: Array<never>) => {
      seen.readdirs.push(String(path));
      return (readdir as (...args: Array<unknown>) => unknown)(path, ...rest);
    }) as typeof readdir;
    return { watch, readdir };
  }),
  (real) => Effect.sync(() => void Object.assign(system, real)),
);

it.live(
  "opens no watcher once its stream has ended, even when it ended during the first look",
  () =>
    Effect.gen(function* () {
      yield* recording;
      yield* withFilesUi(({ dir }) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => mkdir(`${dir}/a/b/c`, { recursive: true }));
          yield* Effect.promise(() => writeFile(`${dir}/a/b/c/f`, "x"));
          for (let wait = 0; wait < 16; wait++)
            yield* Effect.scoped(
              Effect.gen(function* () {
                yield* watched(`${dir}/a/b/c/f`);
                yield* listed(`${dir}/a/b/c`);
                yield* Effect.sleep(`${wait / 2} millis`);
              }),
            );
        }),
      );
      yield* Effect.sleep("500 millis");
      expect(seen.live.size).toBe(0);
    }),
);

it.live("stats only the entry an event names when the list already holds it", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* recording;
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/big`);
        for (let at = 0; at < 5001; at += 500)
          await Promise.all(
            Array.from({ length: Math.min(500, 5001 - at) }, (_, index) =>
              writeFile(`${dir}/big/f${at + index}`, "x"),
            ),
          );
      });
      const list = yield* listed(`${dir}/big`);
      const first: Listing = yield* list.next(0, "5 seconds", () => true);
      const held = first.entries[0]?.name ?? "";
      const reads = seen.readdirs.filter((path) => path === `${dir}/big`).length;
      yield* Effect.promise(() => appendFile(`${dir}/big/${held}`, "yy"));
      const next = yield* list.next(
        1,
        "2 seconds",
        ({ entries }) => entries.find(({ name }) => name === held)?.size === 3,
      );
      expect(next.entries.length).toBe(5000);
      expect(seen.readdirs.filter((path) => path === `${dir}/big`).length).toBe(reads);
    }),
  ),
);

it.live("goes on following in one stream when another stream on the same folder ends", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => mkdir(`${dir}/d`));
      yield* Effect.promise(() => writeFile(`${dir}/d/f`, "x"));
      const list = yield* listed(`${dir}/d`);
      yield* list.next(0, "1 second", () => true);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* watched(`${dir}/d/f`);
          yield* file.next(0, "1 second", () => true);
        }),
      );
      yield* Effect.promise(() => appendFile(`${dir}/d/f`, "yy"));
      yield* list.next(1, "1 second", ({ entries }) => entries[0]?.size === 3);
    }),
  ),
);
