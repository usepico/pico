import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Runtime from "effect/Runtime";
import * as Host from "@usepico/host";
import type { StartProblem } from "@usepico/kernel-api";
import { HomeLocked } from "./home-lock.ts";
import { NoHomedir } from "./homedir.ts";
import { Restart } from "./restart.ts";

export const ExitCode = {
  ok: 0,
  failure: 1,
  restart: 3,
  usage: 64,
  homeLocked: 75,
  badConfig: 78,
  startRefused: 79,
} as const;

export const failureCode = (failure: unknown) =>
  failure instanceof Restart
    ? ExitCode.restart
    : failure instanceof HomeLocked
      ? ExitCode.homeLocked
      : failure instanceof Host.BadConfig || failure instanceof NoHomedir
        ? ExitCode.badConfig
        : failure instanceof Host.StartRefused
          ? ExitCode.startRefused
          : ExitCode.failure;

export const reason = (failure: unknown) =>
  failure instanceof Host.BadConfig
    ? `${failure.file}: ${failure.message}`
    : failure instanceof Error
      ? failure.message
      : String(failure);

const oneLine = (text: string) => text.replaceAll("\r", "\\r").replaceAll("\n", "\\n");

export const teardown: Runtime.Teardown = (exit, onExit) =>
  onExit(
    Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)
      ? ExitCode.ok
      : failureCode(Cause.squash(exit.cause)),
  );

export const refusal = ({ problems }: { readonly problems: ReadonlyArray<StartProblem> }) =>
  [
    `pico-daemon: the start was refused, ${problems.length === 1 ? "1 problem" : `${problems.length} problems`}:`,
    ...problems.map(({ message }) => `pico-daemon:   ${oneLine(message)}`),
  ].join("\n");

export const reported = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const failure = Cause.squash(cause);
  return Console.error(
    failure instanceof Host.StartRefused
      ? refusal(failure)
      : `pico-daemon: ${oneLine(reason(failure))}`,
  );
};
