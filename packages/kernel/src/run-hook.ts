import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import type { Registration } from "./hook-registry.ts";
import { hookTimeout } from "./hook-timeout.ts";
import { withOwnServices } from "./own-services.ts";
import { printable } from "./printable.ts";

const skipped = (registration: Registration, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(
    `the ${registration.hook} handler of ${registration.owner} failed; the hook goes on without it`,
    printable(cause),
  ).pipe(Effect.annotateLogs({ plugin: registration.owner }));

const runHandler = (
  lingering: FiberSet.FiberSet<unknown, unknown>,
  registration: Registration,
  value: unknown,
): Effect.Effect<void> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const timeout = registration.options.timeout ?? hookTimeout;
      const fiber = yield* FiberSet.run(
        lingering,
        Effect.suspend(() => registration.handler(value)).pipe(
          withOwnServices(registration.services),
        ),
      );
      const ended = yield* restore(Effect.timeoutOption(Fiber.await(fiber), timeout)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => fiber.interruptUnsafe())),
      );
      if (Option.isNone(ended)) {
        fiber.interruptUnsafe();
        return yield* skipped(
          registration,
          Cause.fail(`it ran longer than ${Duration.format(timeout)}`),
        );
      }
      if (Exit.isFailure(ended.value)) yield* skipped(registration, ended.value.cause);
    }),
  );

export const runHook = (
  lingering: FiberSet.FiberSet<unknown, unknown>,
  handlers: ReadonlyArray<Registration>,
  value: unknown,
): Effect.Effect<void> =>
  Effect.forEach(handlers, (registration) => runHandler(lingering, registration, value), {
    discard: true,
  });
