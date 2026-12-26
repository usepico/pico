import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  type AnyAction,
  type HandlerServices,
  type StopReason,
} from "@usepico/kernel-api";
import { failedMessage } from "./action-failed.ts";
import { type Admission, handlerServices } from "./admission.ts";
import type { CallRegistry } from "./call-registry.ts";
import { type Failure, failure } from "../failure.ts";
import { encodeOutput } from "./output-encoding.ts";
import { withOwnServices } from "../own-services.ts";
import { defaultTimeout, unexpected } from "./run-call.ts";

type Setup = Effect.Effect<
  Stream.Stream<unknown, unknown, HandlerServices>,
  unknown,
  HandlerServices | Scope.Scope
>;

const failedWith = (
  name: string,
  cause: Cause.Cause<unknown>,
): Stream.Stream<never, ActionFailed> => {
  if (Cause.hasInterruptsOnly(cause)) return Stream.empty;
  const failed = Option.flatMap(Cause.findErrorOption(cause), failedMessage);
  if (Option.isSome(failed)) return Stream.fail(ActionFailed.failed(failed.value));
  return Stream.fromEffect(
    Effect.flatMap(unexpected(name, cause), ({ message }) =>
      Effect.fail(ActionFailed.failed(message)),
    ),
  );
};

const setupOf = ({ registered: { action, handler }, call, input }: Admission): Setup => {
  const noStream = () =>
    Effect.die(new Error(`the handler of ${action.name} returned no Effect of a stream`));
  return Effect.suspend((): Setup => {
    const result: unknown = handler.run(input, call);
    // Plugin.define types a stream action's handler as a setup that yields its stream.
    return Effect.isEffect(result) ? (result as Setup) : noStream();
  }).pipe(
    Effect.flatMap((stream) => (Stream.isStream(stream) ? Effect.succeed(stream) : noStream())),
  );
};

const itemsOf = (action: AnyAction, stream: Stream.Stream<unknown, unknown, HandlerServices>) =>
  stream.pipe(
    Stream.mapEffect((item) =>
      Effect.mapError(encodeOutput(action, item), (problem) =>
        ActionFailed.failed(`${action.name} streamed an item that ${problem}`),
      ),
    ),
    Stream.catchCause((cause) => failedWith(action.name, cause)),
  );

const notStarted = (
  name: string,
  stopped: StopReason | undefined,
  cause: Cause.Cause<unknown>,
): Effect.Effect<Stream.Stream<never>, Failure> => {
  if (Cause.hasInterruptsOnly(cause))
    return stopped === "timeout"
      ? Effect.fail(
          failure(
            "timeout",
            `${name} timed out after ${Duration.format(defaultTimeout)} before its stream started`,
          ),
        )
      : Effect.succeed(Stream.empty);
  const failed = Option.flatMap(Cause.findErrorOption(cause), failedMessage);
  if (Option.isSome(failed)) return Effect.fail(failure("failed", failed.value));
  return Effect.flatMap(unexpected(name, cause), Effect.fail);
};

export const subscription = (
  registry: CallRegistry,
  admission: Admission,
): Effect.Effect<Stream.Stream<Schema.Json, ActionFailed>, Failure, Scope.Scope> =>
  Effect.gen(function* () {
    const { registered } = admission;
    const { action } = registered;
    const queue = yield* Queue.bounded<Schema.Json, ActionFailed | Cause.Done>(1);
    const ready = yield* Deferred.make<Exit.Exit<void, unknown>>();
    const run = Effect.gen(function* () {
      const stream = yield* setupOf(admission);
      yield* Deferred.succeed(ready, Exit.void);
      yield* Stream.runForEach(itemsOf(action, stream), (item) => Queue.offer(queue, item)).pipe(
        Effect.catch((error) => Queue.fail(queue, error)),
      );
    }).pipe(
      Effect.scoped,
      Effect.onError((cause) =>
        Effect.flatMap(Deferred.isDone(ready), (started) =>
          started && !Cause.hasInterruptsOnly(cause)
            ? Effect.flatMap(unexpected(action.name, cause), ({ message }) =>
                Queue.fail(queue, ActionFailed.failed(message)),
              )
            : Effect.void,
        ),
      ),
      withOwnServices(handlerServices(admission)),
    );
    const running = yield* Effect.acquireRelease(registry.start(admission, run), (running) =>
      running.stop("caller"),
    );
    running.fiber.addObserver((exit) => {
      Queue.endUnsafe(queue);
      Deferred.doneUnsafe(ready, Effect.succeed(Exit.asVoid(exit)));
    });
    const waited = yield* Effect.exit(
      Effect.interruptible(Effect.timeoutOption(Deferred.await(ready), defaultTimeout)),
    );
    const exit =
      Exit.isSuccess(waited) && Option.isSome(waited.value)
        ? waited.value.value
        : yield* running.stop(Exit.isSuccess(waited) ? "timeout" : "caller");
    return Exit.isSuccess(exit)
      ? Stream.fromQueue(queue)
      : yield* notStarted(action.name, running.stopped(), exit.cause);
  });
