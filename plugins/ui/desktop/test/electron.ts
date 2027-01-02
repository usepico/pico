// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import { spawn } from "node:child_process";
import { inflateSync } from "node:zlib";
// Builds the desktop app once into a temporary directory and opens it in Electron through
// Playwright's Electron driver, with a fresh or given user data directory. Windows are hidden on
// macOS and shown without focus on Linux. Electron runs the app from test-app, whose package.json is
// the app's own with a main module. That module replaces shell.openExternal, shell.openPath and
// shell.showItemInFolder, counts the windows created while it was still the real one, and then
// imports the app's main module.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import electronPath from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { build } from "@usepico/ui-desktop/build";
import { hostPageOf } from "@usepico/ui-desktop/host-page";
import { ownedBy } from "./owner.ts";

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electronPath;

const testApp = "test-app";

const PackageJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const buildApp = async (dir: string) => {
  await build(dir);
  const entry = await Bun.build({
    entrypoints: [`${import.meta.dirname}/electron-main.ts`],
    outdir: `${dir}/${testApp}`,
    target: "node",
    format: "esm",
    external: ["electron"],
    naming: "main.js",
  });
  if (!entry.success) throw new AggregateError(entry.logs, "the test entry build failed");
  const recorder = await Bun.build({
    entrypoints: [`${import.meta.dirname}/frame-recorder.ts`],
    outdir: `${dir}/${testApp}`,
    target: "node",
    format: "cjs",
    external: ["electron"],
    naming: "frame-recorder.cjs",
  });
  if (!recorder.success) throw new AggregateError(recorder.logs, "the frame recorder build failed");
  const app = Schema.decodeSync(PackageJson)(await Bun.file(`${dir}/package.json`).text());
  await Bun.write(
    `${dir}/${testApp}/package.json`,
    `${JSON.stringify({ ...app, main: "main.js" })}\n`,
  );
};

// What test/electron-main.ts leaves on the main process's globalThis.
// A run of animation frames in which the page computed the same colors; firstFrame counts from the page's first.
export interface PageFrames {
  readonly firstFrame: number;
  readonly frames: number;
  readonly at: number;
  readonly background: string;
  readonly sidebar: string;
  readonly root: string;
  readonly body: string;
  // The groups of the sessions list as JSON: for each, its label and then the ids of its rows.
  readonly sessions: string;
}

interface Harness {
  readonly harness: {
    readonly opened: Array<string>;
    readonly openedPaths: Array<string>;
    readonly openAnswers: Array<string>;
    readonly shownPaths: Array<string>;
    readonly unguardedWindows: number;
    readonly frames: Array<ReadonlyArray<string>>;
    readonly pageFrames: Array<PageFrames>;
  };
}

export interface Window {
  readonly app: ElectronApplication;
  readonly page: Page;
  // The URLs the app passed to shell.openExternal since the last read; it opens none of them.
  readonly opened: Effect.Effect<ReadonlyArray<string>>;
  // The paths the app passed to shell.openPath, and to shell.showItemInFolder, since the last read; it opens none.
  readonly openedPaths: Effect.Effect<ReadonlyArray<string>>;
  readonly shownPaths: Effect.Effect<ReadonlyArray<string>>;
  // Makes the next shell.openPath answer with Electron's error, such as "Failed to open path".
  readonly answerOpen: (error: string) => Effect.Effect<void>;
  // The colors sampled in each frame the window painted since it opened, when PICO_TEST_FRAMES is set in env.
  readonly frames: Effect.Effect<ReadonlyArray<ReadonlyArray<string>>>;
  // What the page computed in each of its animation frames from the first, as runs of the same, with PICO_TEST_FRAMES.
  readonly pageFrames: Effect.Effect<ReadonlyArray<PageFrames>>;
}

// The window stays open until the scope closes or the test calls quit, which quits the app the way
// closing its window does.
export const openApp = (
  dir: string,
  {
    userData,
    args,
    env,
    hidden = false,
  }: {
    readonly userData: string;
    readonly args: ReadonlyArray<string>;
    readonly env: Readonly<Record<string, string>>;
    // Keeps the windows hidden on Linux, for a test that a known product fault breaks more often
    // in a shown window.
    readonly hidden?: boolean;
  },
) =>
  Effect.gen(function* () {
    const app = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        if (typeof binary !== "string") throw new Error("the electron package names no binary");
        return _electron.launch({
          executablePath: binary,
          args: [`${dir}/${testApp}`, `--user-data-dir=${userData}`, "--background", ...args],
          env: { ...env, ...(hidden ? { PICO_TEST_HIDDEN: "1" } : {}), ...ownedBy(process.pid) },
        });
      }),
      (app) => Effect.promise(() => app.close()),
    );
    const opened = Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.opened.splice(0)),
    );
    const openedPaths = Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.openedPaths.splice(0)),
    );
    const shownPaths = Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.shownPaths.splice(0)),
    );
    const answerOpen = (error: string) =>
      Effect.promise(() =>
        app.evaluate((_electron, next) => {
          (globalThis as unknown as Harness).harness.openAnswers.push(next);
        }, error),
      );
    const frames = Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.frames.slice()),
    );
    const pageFrames = Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.pageFrames.slice()),
    );
    const page = yield* Effect.promise(() => hostPageOf(app));
    const unguarded = yield* Effect.promise(() =>
      app.evaluate(() => (globalThis as unknown as Harness).harness.unguardedWindows),
    );
    if (unguarded > 0)
      return yield* Effect.die(
        new Error(`${unguarded} window(s) opened before the shell was replaced`),
      );
    return {
      app,
      page,
      opened,
      openedPaths,
      shownPaths,
      answerOpen,
      frames,
      pageFrames,
    } satisfies Window;
  });

// Starts the built app with no Playwright connection, and stops it at the end of the scope. Its own pid is the
// only handle, so a test reads what the app writes to a file.
export const startUnattached = (
  dir: string,
  {
    userData,
    args,
    env,
  }: {
    readonly userData: string;
    readonly args: ReadonlyArray<string>;
    readonly env: Readonly<Record<string, string>>;
  },
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof binary !== "string") throw new Error("the electron package names no binary");
      return spawn(
        binary,
        [
          `${dir}/${testApp}`,
          `--user-data-dir=${userData}`,
          "--background",
          // The runner may lack the setup Chromium's sandbox needs, as with Playwright's own launch, which passes it.
          ...(process.platform === "linux" ? ["--no-sandbox"] : []),
          ...args,
        ],
        { env: { ...env, PICO_TEST_HIDDEN: "1", ...ownedBy(process.pid) }, stdio: "ignore" },
      );
    }),
    (child) => Effect.sync(() => void child.kill("SIGKILL")),
  );

// Redundant on Linux, where electron-main.ts shows every window, except that the window is shown by
// the time this returns.
export const shownOnLinux = ({ app }: Window) =>
  process.platform === "linux"
    ? Effect.promise(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().forEach((each) => each.showInactive()),
        ),
      )
    : Effect.void;

// A one-pixel PNG has one scanline, whose first pixel no filter changes, so the pixel is the three bytes after the filter byte.
export const pixelOf = (png: Buffer) => {
  const parts: Array<Buffer> = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") {
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    }
  }
  return [...inflateSync(Buffer.concat(parts)).subarray(1, 4)];
};

export const quit = ({ app }: Window) => Effect.promise(() => app.close());

// The environment with no PICO_HOME and userDir as the user's home directory on every platform, so
// the app never finds a real home of its own.
export const envWith = (userDir: string) => ({
  ...Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      name === "PICO_HOME" || value === undefined ? [] : [[name, value]],
    ),
  ),
  HOME: userDir,
  USERPROFILE: userDir,
});

// The directory of the built app, built once for every test that shares the layer. Electron is opened
// once here, so a test that times the launch does not count the first launch of a binary new to
// macOS, which is slower by about two seconds.
export class BuiltApp extends Context.Service<BuiltApp, string>()("test/BuiltApp") {
  static readonly layer = Layer.effect(
    BuiltApp,
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* Effect.promise(() => buildApp(dir));
      const home = yield* tempDir;
      yield* openApp(dir, {
        userData: yield* tempDir,
        args: ["--home", home],
        env: envWith(home),
      }).pipe(Effect.flatMap(quit), Effect.scoped);
      return dir;
    }),
  );
}
