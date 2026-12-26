// Installs this checkout's plugins into a home the way `pico update` and install:home do, with
// scripts/install-plugins.ts. A test file builds them once, before its tests so that no test's own
// timeout pays for the build, into a directory of its own, which each home links to as its plugins/,
// and removes it when its tests end.
import { afterAll, beforeAll } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { row } from "./disk-plugins.ts";
import { fileText, finished, writeFile } from "./runtime-process.ts";

const script = `${import.meta.dirname}/../../../scripts/install-plugins.ts`;

let shared: Promise<string> | undefined;

const removeShared = (dir: string) =>
  Effect.runPromise(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(dir, { recursive: true })).pipe(
      Effect.provide(BunFileSystem.layer),
    ),
  );

afterAll(async () => {
  const dir = await shared?.catch(() => undefined);
  if (dir !== undefined) await removeShared(dir);
});

const build = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.realPath(yield* fs.makeTempDirectory({ prefix: "pico-plugins-" }));
  // install-plugins is killed and its dir removed 10 seconds before beforeAll gives up on the build.
  yield* finished({
    runtime: [process.execPath, script],
    args: ["--home", dir],
    root: dir,
    // vitest sets NODE_ENV to test, which bun build can write into the bundles.
    env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", NODE_ENV: "development" },
  }).pipe(
    Effect.timeout("110 seconds"),
    Effect.scoped,
    Effect.filterOrElse(
      (run) => run.code === 0,
      (run) => Effect.die(`install-plugins exited ${run.code}: ${run.stderr}`),
    ),
    Effect.onError(() => Effect.ignore(fs.remove(dir, { recursive: true }))),
  );
  return dir;
}).pipe(Effect.provide(BunFileSystem.layer));

const firstPartyPlugins = Effect.promise(() => (shared ??= Effect.runPromise(build)));

// The build keeps the 120 seconds that install-plugins had on its own before it moved here.
beforeAll(() => Effect.runPromise(Effect.asVoid(firstPartyPlugins)), 120_000);

// Points the home's plugins/ and state/plugins.json at this checkout's plugins.
export const withFirstParty = (home: string) =>
  Effect.gen(function* () {
    const dir = yield* firstPartyPlugins;
    yield* writeFile(`${home}/state/plugins.json`, yield* fileText(`${dir}/state/plugins.json`));
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
      fs.symlink(`${dir}/plugins`, `${home}/plugins`),
    ).pipe(Effect.provide(BunFileSystem.layer));
  });

const plugins = [
  "aside",
  "automation",
  "automation-tools",
  "base",
  "compaction",
  "composer-ui",
  "conversation-ui",
  "daemon",
  "fetch",
  "files",
  "fold",
  "history",
  "images",
  "images-ui",
  "instructions",
  "jobs",
  "loop",
  "markdown-ui",
  "mermaid-ui",
  "models",
  "models-ui",
  "pi",
  "profiles",
  "relay",
  "relay-ui",
  "repl",
  "rewind",
  "scratch",
  "server",
  "sessions",
  "shell",
  "skills",
  "tools",
  "transcript",
  "tree-ui",
  "ui",
  "workspaces",
  "workspaces-ui",
];

type Shown = Readonly<Record<string, readonly [name: string, status: string]>>;

const offByDefault: Shown = { relay: ["pico/relay", "off  off by default"] };

export const report = (changed: Shown = {}) => [
  ...plugins.map((plugin) =>
    row(
      `@usepico/${plugin}`,
      ...(changed[plugin] ?? offByDefault[plugin] ?? ([`pico/${plugin}`, "on"] as const)),
    ),
  ),
  "pico-daemon ready",
  "",
];
