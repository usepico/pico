import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { decodeIndex, differences } from "@usepico/release-blob";
import { decodeStatus, ran } from "../lifecycle/launcher.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import { indexFile, installedDir, type Part } from "./download.ts";
import { onlyWindowCode, windowOpen } from "./window.ts";

// What `usepico update` checks before the first change to the home, each refusal leaving pico and the home as they were.

// Whether bin/ or app/ changed, and what the finished download holds.
export interface Download {
  readonly folder: string;
  readonly parts: ReadonlyArray<Part>;
}

export const entries = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(dir)).pipe(
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

export const closeWindow = (message: string) =>
  failWith(ExitCode.failure, message, "close it, then run `usepico update` again");

// What the window rule says about app/: replace it, leave it, or refuse.
export const appRule = (home: string, download: Download) =>
  Effect.gen(function* () {
    if (!download.parts.includes("app")) return "unchanged" as const;
    const fs = yield* FileSystem.FileSystem;
    const index = decodeIndex(yield* fs.readFile(`${download.folder}/${indexFile}`));
    const differing = differences(index, "app", yield* installedDir(home, "app"));
    if (!(yield* windowOpen(home))) return "replace" as const;
    if (onlyWindowCode(differing)) return "leave" as const;
    return yield* closeWindow(
      `pico's window is open and the new version changes its Electron or its loader (${differing.find((path) => !onlyWindowCode([path])) ?? ""})`,
    );
  });

// A launcher that cannot report a status this version reads would leave nobody a way to start or update pico, so the
// download's own launcher is asked before anything in the home changes. `status` only reads.
export const launcherWorks = (
  target: Target,
  version: string,
  download: Download,
  running: boolean,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const name = (yield* entries(`${download.folder}/bin`)).find(
      (file) => path.parse(file).name === "pico-launcher",
    );
    if (name === undefined) return;
    const launcher = `${download.folder}/bin/${name}`;
    const refuse = (why: string) =>
      failWith(
        ExitCode.failure,
        `the pico-launcher of ${version} does not work: ${why}`,
        `pico was not updated${running ? " and keeps running" : ""}; the published release may be damaged`,
      );
    const run = yield* ran(
      ChildProcess.make(launcher, ["status", "--home", target.home], { stdin: "ignore" }),
    );
    if (run.code !== 0)
      return yield* refuse(
        `\`status\` exited with code ${run.code}${run.stderr === "" ? "" : `: ${run.stderr.trim()}`}`,
      );
    yield* decodeStatus(run.stdout.trim()).pipe(
      Effect.catchTag("SchemaError", () =>
        refuse("`status` printed what this version of pico does not read"),
      ),
    );
  });
