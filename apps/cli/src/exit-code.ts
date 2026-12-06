import * as Cause from "effect/Cause";
import * as CliError from "effect/cli/CliError";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";

export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  { code: Schema.String, message: Schema.String },
) {}

export class UsageError extends Schema.TaggedError<UsageError, { readonly brand: unique symbol }>()(
  "UsageError",
  { message: Schema.String },
) {}

export class CommandFailed extends Schema.TaggedError<
  CommandFailed,
  { readonly brand: unique symbol }
>()("CommandFailed", { message: Schema.String }) {}

export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Unavailable", { message: Schema.String }) {}

export class StdoutClosed extends Schema.TaggedError<
  StdoutClosed,
  { readonly brand: unique symbol }
>()("StdoutClosed", {}) {}

export class StdoutFailed extends Schema.TaggedError<
  StdoutFailed,
  { readonly brand: unique symbol }
>()("StdoutFailed", { message: Schema.String }) {}

export const exitCodes = [
  [
    0,
    "the answer is printed: a call succeeded, a stream ended, info printed, or plugins met no Conflict",
  ],
  [
    1,
    "the daemon answered no: a call or stream failed, or plugins hit a Conflict; stderr has <code>: <message>; or a daemon command was refused: pico.toml does not parse, the daemon did not come up, or launchctl refused",
  ],
  [
    2,
    "usage error, such as an unknown command or flag, input that is not JSON, or a request too large to send; nothing sent",
  ],
  [
    69,
    "no daemon or supervisor answered: not running, token or protocol refused, the connection dropped, or no answer in time; or launchd did not answer, or no login item on this platform",
  ],
  [70, "a defect in the daemon's answer or in pico-agent, or stdout failed other than by closing"],
  [130, "interrupted by Ctrl-C or SIGTERM"],
  [141, "stdout closed, for example by | head"],
] as const;

const failureCode = (failure: unknown): number => {
  if (failure instanceof Refused || failure instanceof CommandFailed) return 1;
  if (failure instanceof UsageError) return 2;
  if (failure instanceof Unavailable) return 69;
  return 70;
};

const isHelp = (failure: unknown): failure is CliError.ShowHelp =>
  CliError.isCliError(failure) && failure._tag === "ShowHelp";

const exitCodeOf = (cause: Cause.Cause<unknown>): number => {
  if (Cause.hasInterruptsOnly(cause)) return 130;
  const failure = Cause.squash(cause);
  if (failure instanceof StdoutClosed) return 141;
  if (Cause.hasDies(cause)) return 70;
  if (isHelp(failure)) return failure.errors.length > 0 ? 2 : 0;
  return failureCode(failure);
};

export const teardown: Runtime.Teardown = (exit, onExit) =>
  onExit(Exit.isSuccess(exit) ? 0 : exitCodeOf(exit.cause));

export const reported = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const failure = Cause.squash(cause);
  if (failure instanceof StdoutClosed) return Effect.void;
  if (failure instanceof StdoutFailed)
    return Console.error(`pico-agent: cannot write to stdout: ${failure.message}`);
  if (Cause.hasDies(cause)) return Console.error(`pico-agent: ${Cause.pretty(cause)}`);
  if (failure instanceof Refused) return Console.error(`${failure.code}: ${failure.message}`);
  if (
    failure instanceof UsageError ||
    failure instanceof Unavailable ||
    failure instanceof CommandFailed
  )
    return Console.error(`pico-agent: ${failure.message}`);
  if (isHelp(failure)) return Effect.void;
  return Console.error(`pico-agent: ${Cause.pretty(cause)}`);
};
