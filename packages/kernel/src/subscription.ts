import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@pico/kernel-api";
import type { Admission } from "./admission.ts";
import type { CallRegistry } from "./call-registry.ts";
import { issueOf } from "./failure.ts";
import { withOwnServices } from "./own-services.ts";
import { unexpected } from "./run-call.ts";

const failedWith = (
  name: string,
  cause: Cause.Cause<unknown>,
): Stream.Stream<never, ActionFailed> => {
  if (Cause.hasInterruptsOnly(cause)) return Stream.empty;
  const error = Cause.findErrorOption(cause);
  if (Option.isSome(error) && error.value instanceof ActionFailed)
    return Stream.fail(ActionFailed.failed(error.value.message));
  return Stream.fromEffect(
    Effect.flatMap(unexpected(name, cause), ({ message }) =>
      Effect.fail(ActionFailed.failed(message)),
    ),
  );
};

export const subscription = (
  registry: CallRegistry,
  admission: Admission,
): Effect.Effect<Stream.Stream<Schema.Json, ActionFailed>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { registered, call, input } = admission;
    const { action, handler } = registered;
    const queue = yield* Queue.bounded<Schema.Json, ActionFailed | Cause.Done>(1);
    const items = Stream.unwrap(
      Effect.sync(() => {
        const result = handler.run(input, call);
        return Stream.isStream(result)
          ? result
          : Stream.die(new Error(`the handler of ${action.name} returned no stream`));
      }),
    ).pipe(
      Stream.mapEffect((item) =>
        Schema.encodeUnknownEffect(action.output)(item).pipe(
          Effect.mapError((error) =>
            ActionFailed.failed(
              `${action.name} streamed an item that does not match its output schema: ${issueOf(error)}`,
            ),
          ),
        ),
      ),
      Stream.catchCause((cause) => failedWith(action.name, cause)),
    );
    const running = yield* Effect.acquireRelease(
      registry.start(
        admission,
        Stream.runForEach(items, (item) => Queue.offer(queue, item)).pipe(
          Effect.catch((error) => Queue.fail(queue, error)),
          withOwnServices(registered.services(call)),
        ),
      ),
      (running) => running.stop("caller"),
    );
    running.fiber.addObserver(() => Queue.endUnsafe(queue));
    return Stream.fromQueue(queue);
  });
