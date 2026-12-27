import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { exists, tempHome, writeFile } from "../../test/host.ts";
import {
  alone,
  gatedSetup,
  gates,
  loadingOf,
  recordFile,
  start,
  startedInBackground,
  threw,
  thrownAt,
  written,
} from "../../test/faults.ts";
import { link, manifest, named, plugin } from "../../test/user-plugins.ts";

describe("an error of pico's own whose frames are written in each form", () => {
  const forms: ReadonlyArray<readonly [string, (file: string) => string]> = [
    ["bare", (file) => `    at ${file}:5:3`],
    ["async bare", (file) => `    at async ${file}:5:3`],
    ["parenthesised", (file) => `    at run (${file}:5:3)`],
  ];
  for (const [name, frame] of forms) {
    it.live(
      `clears the loading plugin with a ${name} frame in the release and keeps it with one in its node_modules`,
      () =>
        Effect.gen(function* () {
          const home = yield* tempHome;
          yield* alone("uncaughtException");
          const open = yield* gates("slow");
          yield* plugin(home, "slow", gatedSetup("slow"));
          let release = "";
          const fiber = yield* startedInBackground(home, [], (dir) => (release = dir));
          yield* loadingOf(home, "@me/slow", "setup");
          threw(
            thrownAt("a dependency", [frame(`${release}/packages/host/node_modules/dep/index.js`)]),
          );
          expect((yield* written(home)).loading?.package).toBe("@me/slow");
          threw(thrownAt("pico's own", [frame(`${release}/packages/host/src/layer.ts`)]));
          expect(yield* written(home)).toStrictEqual({ loading: null, off: [] });
          open("slow");
          yield* Fiber.join(fiber);
        }).pipe(Effect.scoped),
      30_000,
    );
  }
});

describe("a stack frame of a plugin", () => {
  it.live(
    "is looked for in lines that start with at, also when the message was changed after the error was made",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        yield* plugin(home, "good");
        yield* plugin(home, "bad", {
          "package.json": manifest("@me/bad"),
          "index.ts": named("me/bad"),
        });
        yield* start(home, "77");
        const error = thrownAt(
          `failed\n  at ${home}/user/plugins/good/index.ts:1:2\nfailed (${home}/user/plugins/good/index.ts:1:2)`,
          [`    at f (${home}/user/plugins/bad/index.ts:3:9)`],
        );
        error.message = "changed";
        threw(error);
        expect((yield* written(home)).off.map((one) => one.package)).toStrictEqual(["@me/bad"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is looked for after the message of the error, whose own lines that look like frames name nobody",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        yield* plugin(home, "innocent");
        yield* plugin(home, "source", {
          "package.json": manifest("@me/source"),
          "index.ts": named("me/source"),
        });
        yield* start(home, "77");
        threw(
          thrownAt(`Outer\n    at ${home}/user/plugins/innocent/index.ts:4:2`, [
            `    at f (${home}/user/plugins/source/index.ts:3:9)`,
          ]),
        );
        expect((yield* written(home)).off.map((one) => one.package)).toStrictEqual(["@me/source"]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "keeps the loading plugin when a message of lines that look like frames of the release comes from a dependency",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        const open = yield* gates("slow");
        yield* plugin(home, "slow", gatedSetup("slow"));
        let release = "";
        const fiber = yield* startedInBackground(home, [], (dir) => (release = dir));
        yield* loadingOf(home, "@me/slow", "setup");
        threw(
          thrownAt(`Outer error:\n    at run (${release}/packages/host/src/layer.ts:5:3)\nmore`, [
            `    at run (${release}/packages/host/node_modules/dep/index.js:5:3)`,
          ]),
        );
        expect((yield* written(home)).loading?.package).toBe("@me/slow");
        open("slow");
        yield* Fiber.join(fiber);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "names it whatever its folder or the home holds, in each form Bun prints a frame",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const parent = yield* tempHome;
        const folders = ["my plugin", "my (plugin)", "plain"];
        const homes = ["home with space", "home (copy)", "a b/(c)"];
        for (const [index, name] of homes.entries()) {
          const home = `${parent}/${name}`;
          const names = folders.map((_, at) => folders[(at + index) % folders.length] ?? "");
          for (const [at, folder] of names.entries())
            yield* plugin(home, folder, {
              "package.json": manifest(`@me/p${at}`),
              "index.ts": named(`me/p${at}`),
            });
          yield* start(home, "77");
          const frames = names.map((folder, at) => {
            const file = `${home}/user/plugins/${folder}/index.ts`;
            return (
              [`    at f (${file}:3:9)`, `    at ${file}:3:9`, `    at async f (${file}:3:9)`][
                at
              ] ?? ""
            );
          });
          for (const [at, frame] of frames.entries())
            threw(thrownAt(`boom ${at}`, ["    at g (/opt/pico/effect.js:1:1)", frame]));
          expect((yield* written(home)).off).toStrictEqual(
            names.map((folder, at) => ({
              package: `@me/p${at}`,
              reason: `it threw "boom ${at}" and nothing caught it, at ${folder}/index.ts:3; fix it, then run pico restart`,
            })),
          );
        }
      }).pipe(Effect.scoped),
    30_000,
  );

  it.live(
    "is the longest folder's when a plugin's folder lies inside another's",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        const home = yield* tempHome;
        const work = yield* tempHome;
        yield* writeFile(`${work}/project/package.json`, manifest("@me/parent"));
        yield* writeFile(`${work}/project/index.ts`, named("me/parent"));
        yield* writeFile(`${work}/project/child/package.json`, manifest("@me/child"));
        yield* writeFile(`${work}/project/child/index.ts`, named("me/child"));
        yield* link(`${work}/project`, `${home}/user/plugins/a`);
        yield* link(`${work}/project/child`, `${home}/user/plugins/b`);
        yield* start(home, "77");
        const real = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.realPath(`${work}/project/child/index.ts`),
        ).pipe(Effect.provide(BunFileSystem.layer));
        threw(thrownAt("boom", [`    at f (${real}:3:9)`]));
        expect((yield* written(home)).off.map(({ package: pkg }) => pkg)).toStrictEqual([
          "@me/child",
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a plugin's own listeners", () => {
  it.live(
    "keep pico from naming the plugin for an error that one of them handles, and from ending on a rejection that one of them handles",
    () =>
      Effect.gen(function* () {
        yield* alone("uncaughtException");
        yield* alone("unhandledRejection");
        const home = yield* tempHome;
        yield* plugin(home, "bad");
        yield* start(home, "77");
        const frame = `    at f (${home}/user/plugins/bad/index.ts:3:9)`;
        const handler = () => undefined;
        process.on("uncaughtException", handler);
        threw(thrownAt("handled", [frame]));
        expect((yield* written(home)).off).toStrictEqual([]);
        process.on("unhandledRejection", handler);
        process.emit("unhandledRejection", thrownAt("handled too", [frame]), Promise.resolve());
        expect((yield* written(home)).off).toStrictEqual([]);
        process.off("uncaughtException", handler);
        process.off("unhandledRejection", handler);
        threw(thrownAt("unhandled", [frame]));
        expect((yield* written(home)).off).toHaveLength(1);
      }).pipe(Effect.scoped),
    30_000,
  );
});

describe("a home without user plugins", () => {
  it.live(
    "has no record and no listener",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const before = process.listenerCount("exit");
        yield* start(home, "77");
        expect(yield* exists(recordFile(home))).toBe(false);
        expect(process.listenerCount("exit")).toBe(before);
      }).pipe(Effect.scoped),
    30_000,
  );
});
