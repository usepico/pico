import { stat } from "node:fs/promises";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { mirrorHome, mirrorHomeUntil } from "@usepico/ui-mobile/home-mirror";
import { picoHome, readFile, writeFile } from "@usepico/ui-page/testing";

const inodeOf = (file: string) => Effect.promise(async () => (await stat(file)).ino);

it.effect(
  "keeps a file only its owner reads, with the home's server.json as it is or the code reading it failed with, and leaves the file alone while nothing changed",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const file = `${home}/pico-home.json`;
      const mirrored = Effect.andThen(
        Effect.promise(() => mirrorHome(serverDir, file)),
        Effect.map(readFile(file), (text) => JSON.parse(text) as unknown),
      );
      expect(yield* mirrored).toStrictEqual({
        serverDir,
        serverJson: { _tag: "Failed", code: "ENOENT" },
      });
      yield* writeFile(`${serverDir}/server.json`, '{"port":1}');
      expect(yield* mirrored).toStrictEqual({
        serverDir,
        serverJson: { _tag: "Read", text: '{"port":1}' },
      });
      expect(yield* Effect.promise(async () => (await stat(file)).mode & 0o777)).toBe(0o600);
      const inode = yield* inodeOf(file);
      yield* mirrored;
      expect(yield* inodeOf(file)).toBe(inode);
    }).pipe(Effect.scoped),
);

it.effect("keeps the file until it is stopped, and then removes it", () =>
  Effect.gen(function* () {
    const { home, serverDir } = yield* picoHome;
    const file = `${home}/pico-home.json`;
    yield* Effect.promise(async () => {
      const there = () => Bun.file(file).exists();
      const stop = new AbortController();
      const mirroring = mirrorHomeUntil(stop.signal, serverDir, file);
      while (!(await there())) await new Promise((resolve) => setImmediate(resolve));
      stop.abort();
      await mirroring;
      expect(await there()).toBe(false);
    });
  }).pipe(Effect.scoped),
);
