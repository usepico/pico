// Builds a release of this checkout with scripts/release.ts, once for a test file before its tests,
// and moves it to a directory with nothing else in it, so a run finds nothing the build left beside it.
import { afterAll, beforeAll } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { finished } from "./runtime-process.ts";

const script = `${import.meta.dirname}/../../../scripts/release.ts`;

export const builtRelease = (root: string, out: string) =>
  finished({
    runtime: [process.execPath, script],
    args: ["--out", out],
    root,
    // vitest sets NODE_ENV to test, which bun build can write into the bundles.
    env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", NODE_ENV: "development" },
  }).pipe(
    Effect.scoped,
    Effect.flatMap((run) =>
      run.code === 0
        ? Effect.void
        : Effect.die(`release.ts exited ${run.code}: ${run.stdout}${run.stderr}`),
    ),
  );

// The command usepico and pico-launcher run a release with, up to main.ts's own arguments.
export const runtimeOf = (release: string, ...flags: ReadonlyArray<string>) => [
  `${release}/pico-runtime`,
  "--no-env-file",
  `--config=${release}/bunfig.toml`,
  `--tsconfig-override=${release}/tsconfig.json`,
  ...flags,
  `${release}/packages/runtime/src/main.ts`,
];

export const sharedRelease = () => {
  let dir: string | undefined;
  const runFs = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem>) =>
    Effect.runPromise(Effect.provide(effect, BunFileSystem.layer));
  beforeAll(async () => {
    await runFs(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        dir = yield* fs.realPath(yield* fs.makeTempDirectory({ prefix: "pico-release-" }));
        // Shorter than the hook's own limit, which would leave release.ts running.
        yield* builtRelease(dir, `${dir}/built`).pipe(Effect.timeout("110 seconds"));
        yield* fs.rename(`${dir}/built`, `${dir}/release`);
      }),
    );
  }, 120_000);
  afterAll(async () => {
    const root = dir;
    if (root !== undefined)
      await runFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(root, { recursive: true })),
      );
  });
  return () => `${dir}/release`;
};

// A copy of a built release made of hard links, so that it holds no second copy of the files. A
// test replaces a file of the copy, never writes through it, or the shared release changes too.
// -P is needed: GNU cp -Rl otherwise follows the release's symlinks, which form cycles.
export const linkedCopy = (release: string, copy: string) => {
  const made = Bun.spawnSync(["cp", "-RPl", release, copy]);
  if (made.exitCode !== 0) throw new Error(`cp failed: ${made.stderr.toString()}`);
};
