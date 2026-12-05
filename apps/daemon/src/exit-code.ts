import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Runtime from "effect/Runtime";
import * as Host from "@pico/host";

const configExit = 78;

const exitCodeOf = (cause: Cause.Cause<unknown>) => {
  const failure = Cause.squash(cause);
  return failure instanceof Host.BadConfig || failure instanceof Host.PluginConflict
    ? configExit
    : 1;
};

export const teardown: Runtime.Teardown = (exit, onExit) =>
  onExit(Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause) ? 0 : exitCodeOf(exit.cause));

export const reported = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const failure = Cause.squash(cause);
  return Console.error(
    `pico-daemon: ${failure instanceof Error && !Cause.hasDies(cause) ? failure.message : Cause.pretty(cause)}`,
  );
};
