import * as Effect from "effect/Effect";
import type { Registration } from "./registration.ts";

export const accepted = (all: ReadonlyArray<Registration>) =>
  Effect.gen(function* () {
    const registrations = new Map<string, Registration>();
    for (const registration of all) {
      const automation = registration.workflow._tag;
      if (registrations.has(automation))
        yield* Effect.logError(
          `the automation ${automation} is not registered: another registration has its name`,
        );
      else registrations.set(automation, registration);
    }
    return registrations;
  });
