import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Outcome, StopReason } from "@usepico/kernel-api";
import { failedMessage } from "./action-failed.ts";
import { type Admission, handlerServices } from "./admission.ts";
import type { CallRegistry, Running } from "./call-registry.ts";
import { failure } from "../failure.ts";
import { isolated } from "./isolated.ts";
import { encodeOutput } from "./output-encoding.ts";
import { withOwnServices } from "../own-services.ts";

export const defaultTimeout = Duration.seconds(5);

const interrupted = (name: string, stopped: StopReason | undefined, parent: string | undefined) => {
  const reason =
    stopped === "parent"
      ? `, because the call ${parent} it ran under ended`
      : stopped === "shutdown"
        ? ", because pico is shutting down"
        : "";
  return failure("interrupted", `${name} was interrupted before it finished${reason}`);
};

export const unexpected = (name: string, cause: Cause.Cause<unknown>) =>
  Effect.as(
    Effect.logError(`${name} failed with a defect`, cause),
    failure("failed", `${name} failed with an unexpected error; the details are in pico's log`),
  );

const conclude = (
  { registered: { action }, call }: Admission,
  running: Running<unknown, unknown>,
  exit: Exit.Exit<unknown, unknown>,
  timeout: Duration.Duration,
): Effect.Effect<Outcome> => {
  if (Exit.isSuccess(exit))
    return encodeOutput(action, exit.value).pipe(
      Effect.map((output): Outcome => ({ _tag: "Success", output })),
      Effect.catch((problem) =>
        Effect.succeed(failure("failed", `${action.name} returned an output that ${problem}`)),
      ),
      Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>
        Effect.succeed(
          failure(
            "interrupted",
            `${action.name} ran, but the encoding of its output was interrupted, so its output is lost`,
          ),
        ),
      ),
    );
  const failed = Option.flatMap(Cause.findErrorOption(exit.cause), failedMessage);
  if (Option.isSome(failed)) return Effect.succeed(failure("failed", failed.value));
  if (!Cause.hasInterruptsOnly(exit.cause)) return unexpected(action.name, exit.cause);
  const stopped = running.stopped();
  return Effect.succeed(
    stopped === "timeout"
      ? failure("timeout", `${action.name} timed out after ${Duration.format(timeout)}`)
      : interrupted(action.name, stopped, call.chain.at(-1)?.id),
  );
};

export const runCall = (
  registry: CallRegistry,
  admission: Admission,
  timeout: Duration.Duration | undefined,
): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const { registered, call, input } = admission;
    const { action, handler } = registered;
    const limit = timeout ?? handler.timeout?.(input) ?? action.timeout ?? defaultTimeout;
    const run = Effect.suspend(() => {
      const result = handler.run(input, call);
      return Stream.isStream(result)
        ? Effect.die(new Error(`the handler of ${action.name} returned a stream`))
        : result;
    }).pipe(withOwnServices(handlerServices(admission)));
    const running = yield* registry.start(admission, run);
    const waited = yield* Effect.exit(
      Effect.interruptible(Effect.timeoutOption(Fiber.await(running.fiber), limit)),
    );
    const exit =
      Exit.isSuccess(waited) && Option.isSome(waited.value)
        ? waited.value.value
        : yield* running.stop(Exit.isSuccess(waited) ? "timeout" : "caller");
    return yield* isolated(conclude(admission, running, exit, limit));
  });
