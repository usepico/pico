import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Runtime from "effect/Runtime";
import * as Host from "@pico/host";
import { HomeLocked } from "./home-lock.ts";

export const ExitCode = {
  usage: 64,
  homeLocked: 75,
  badConfig: 78,
} as const;

const failureCode = (failure: unknown) =>
  failure instanceof HomeLocked
    ? ExitCode.homeLocked
    : failure instanceof Host.BadConfig
      ? ExitCode.badConfig
      : 1;

const reason = (failure: unknown) =>
  failure instanceof Host.BadConfig
    ? `${failure.file}: ${failure.message}`
    : failure instanceof Error
      ? failure.message
      : String(failure);

const oneLine = (text: string) => text.replaceAll("\r", "\\r").replaceAll("\n", "\\n");

export const teardown: Runtime.Teardown = (exit, onExit) =>
  onExit(
    Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)
      ? 0
      : failureCode(Cause.squash(exit.cause)),
  );

export const reported = (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause)
    ? Effect.void
    : Console.error(`pico-daemon: ${oneLine(reason(Cause.squash(cause)))}`);
