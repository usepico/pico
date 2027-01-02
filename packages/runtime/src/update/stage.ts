import * as Console from "effect/Console";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Effect from "effect/Effect";
import { type LauncherStatus, ran } from "../lifecycle/launcher.ts";
import { failWith, type Target } from "../lifecycle/target.ts";

// pico-launcher moves `release` into versions/ and stages it, or says why it cannot. Its output comes through pipes that
// this process reads, since a launcher that prints to a terminal or pipe that has gone panics and stops before it stages.
export const staged = (target: Target, release: string) =>
  Effect.gen(function* () {
    const run = yield* ran(
      ChildProcess.make(target.launcher, ["stage", "--home", target.home, release], {
        detached: false,
        stdin: "ignore",
      }),
    );
    if (run.stdout !== "") yield* Console.log(run.stdout.trimEnd());
    if (run.stderr !== "") yield* Console.error(run.stderr.trimEnd());
    if (run.code !== 0) return yield* failWith(run.code);
  });

export const alreadyAt = (version: string, status: LauncherStatus) => {
  if (version !== status.running && version !== status.current) return undefined;
  const staged = status.staged?.version;
  if (staged === undefined || staged === version) return `pico is already at ${version}`;
  return status.running === staged
    ? `${version} is already current, but pico runs ${staged} on trial`
    : `${version} is already current, but ${staged} is staged, so pico runs ${staged} when it next starts`;
};
