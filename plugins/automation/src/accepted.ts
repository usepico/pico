import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import type { Registration } from "./registration.ts";

const refused = (automation: string, why: string) =>
  Effect.logError(`the automation ${automation} is not registered: ${why}`);

const badExpression = ({ crons }: Registration): string | undefined =>
  crons.find(({ expression }) => {
    try {
      Cron.next(Cron.parseUnsafe(expression));
      return false;
    } catch {
      return true;
    }
  })?.expression;

export const accepted = (all: ReadonlyArray<Registration>) =>
  Effect.gen(function* () {
    const registrations = new Map<string, Registration>();
    for (const registration of all) {
      const automation = registration.workflow._tag;
      const expression = badExpression(registration);
      if (expression !== undefined)
        yield* refused(automation, `its cron expression "${expression}" is not valid`);
      else if (registrations.has(automation))
        yield* refused(automation, "another registration has its name");
      else registrations.set(automation, registration);
    }
    return registrations;
  });
