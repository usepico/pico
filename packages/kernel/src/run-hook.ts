import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { Registration } from "./hook-registry.ts";
import { hookTimeout } from "./hook-timeout.ts";
import { withOwnServices } from "./own-services.ts";

const runHandler = (registration: Registration, value: unknown): Effect.Effect<void> => {
  const timeout = registration.options.timeout ?? hookTimeout;
  return Effect.suspend(() => registration.handler(value)).pipe(
    withOwnServices(registration.services),
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.fail(`it ran longer than ${Duration.format(timeout)}`),
    }),
    Effect.asVoid,
    Effect.catchCause((cause) =>
      Effect.logWarning(
        `the ${registration.hook} handler of ${registration.owner} failed; the hook goes on without it`,
        cause,
      ).pipe(Effect.annotateLogs({ plugin: registration.owner })),
    ),
  );
};

export const runHook = (
  handlers: ReadonlyArray<Registration>,
  value: unknown,
): Effect.Effect<void> =>
  Effect.forEach(handlers, (registration) => runHandler(registration, value), { discard: true });
