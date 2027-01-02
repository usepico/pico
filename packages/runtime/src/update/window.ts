import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ran } from "../lifecycle/launcher.ts";
import { ExitCode, failWith } from "../lifecycle/target.ts";

// The app's files that hold the window's copy of its code and the version text. Any other file of app/ that differs
// belongs to Electron or to the loader, and a running window holds those files open.
const windowFiles = [
  /^app\/pico\.app\/Contents\/(?:Info\.plist|_CodeSignature(?:\/CodeResources)?|MacOS\/pico)$/u,
  /^app\/pico\.app\/Contents\/Resources\/app\/(?:package\.json|window(?:\/.*)?)$/u,
  /^app\/resources\/app\/(?:package\.json|window(?:\/.*)?)$/u,
];

// Whether a window that is open could go on with the new app's window code alone, coming from the page.
export const onlyWindowCode = (differing: ReadonlyArray<string>) =>
  differing.every((path) => windowFiles.some((pattern) => pattern.test(path)));

const unixListing = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const listing = yield* ran(
      ChildProcess.make("ps", ["-ww", "-A", "-o", "command="], { stdin: "ignore" }),
    );
    if (listing.code !== 0) return undefined;
    const real = yield* fs.realPath(home).pipe(Effect.orElseSucceed(() => home));
    const prefixes = [home, real].map((dir) => `${path.join(dir, "app", "pico.app")}/Contents/`);
    return listing.stdout
      .split("\n")
      .some((line) => prefixes.some((prefix) => line.startsWith(prefix)));
  });

const windowsListing = (home: string) =>
  Effect.gen(function* () {
    const script =
      "$p = $env:PICO_APP + '\\'; @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($p, [StringComparison]::OrdinalIgnoreCase) }).Count";
    const run = yield* ran(
      ChildProcess.make("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        stdin: "ignore",
        env: { PICO_APP: (yield* Path.Path).join(home, "app") },
        extendEnv: true,
      }),
    );
    return run.code === 0 ? Number(run.stdout.trim()) > 0 : undefined;
  });

// Whether a process runs from the home's app/, found the way install.sh and install.ps1 find it.
export const windowOpen = (home: string) =>
  Effect.gen(function* () {
    const open = yield* process.platform === "win32" ? windowsListing(home) : unixListing(home);
    if (open === undefined)
      return yield* failWith(
        ExitCode.failure,
        "could not check whether pico's window is open: the process list did not come",
      );
    return open;
  });
