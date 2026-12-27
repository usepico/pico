import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { encode } from "./end.ts";
import { labelOf } from "./label.ts";
import type { Engine } from "./engine.ts";
import type { Registration } from "./registration.ts";
import type { Store } from "./store.ts";

// A timer may stand still while the machine sleeps, so the loop reads the clock at least this often.
const longestSleep = Duration.toMillis(Duration.minutes(1));

const latestDue = ({ crons }: Registration, after: number, now: number) =>
  crons
    // Cron.prev answers only times before the one it gets.
    .map(({ expression, payload }) => ({
      due: Cron.prev(Cron.parseUnsafe(expression), now + 1),
      payload,
    }))
    .filter(({ due }) => due.getTime() > after)
    .toSorted((a, b) => b.due.getTime() - a.due.getTime())[0];

// The earliest next due time of the crons after now, and null without one.
export const nextDue = (crons: Registration["crons"], now: number) =>
  crons.length === 0
    ? null
    : Math.min(
        ...crons.map(({ expression }) => Cron.next(Cron.parseUnsafe(expression), now).getTime()),
      );

const untilNext = (registrations: ReadonlyArray<Registration>, now: number) =>
  Math.min(
    longestSleep,
    ...registrations.map(({ crons }) => (nextDue(crons, now) ?? Infinity) - now),
  );

// Calls wake once a due time of the registrations has passed. It looks at the clock at least every
// longestSleep, as runCrons does, so that a sleep of the machine does not delay it.
export const wakeAtDue = (registrations: ReadonlyArray<Registration>, wake: Effect.Effect<void>) =>
  Effect.gen(function* () {
    while (registrations.length > 0) {
      const before = yield* Clock.currentTimeMillis;
      const due = Math.min(...registrations.map(({ crons }) => nextDue(crons, before) ?? Infinity));
      yield* Effect.sleep(Math.max(1, Math.min(longestSleep, due - before)));
      if ((yield* Clock.currentTimeMillis) >= due) yield* wake;
    }
  });

// Runs each automation for its latest due time since the last one recorded. That one rule covers a
// due time that just came, one missed while pico was off, and one missed while the machine slept.
export const runCrons = (
  store: Store,
  engine: Engine,
  registrations: ReadonlyArray<Registration>,
) =>
  Effect.gen(function* () {
    const opened = yield* Clock.currentTimeMillis;
    const run = (registration: Registration, now: number) =>
      Effect.gen(function* () {
        const { workflow } = registration;
        const automation = workflow._tag;
        const next = latestDue(registration, yield* store.countsFrom(automation, opened), now);
        if (next === undefined) return;
        const id = `${automation}@${next.due.toISOString()}`;
        const { made, payload } = yield* Effect.suspend(() => {
          const made = next.payload(new Date(next.due));
          return Effect.map(encode(workflow.payloadSchema, made), (payload) => ({ made, payload }));
        }).pipe(Effect.onError(() => store.recordDue(automation, next.due.getTime())));
        const execution = {
          id,
          automation,
          parent: null,
          label: yield* labelOf(registration, made, id),
          compensates: false,
          payload,
          started: now,
        };
        const save = store.insertDue(execution, next.due.getTime());
        if (!(yield* engine.begin(workflow, execution, save)))
          yield* Effect.logInfo(`${id} is skipped: the cron run before it has not ended`);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`the cron run of ${registration.workflow._tag} did not start`, cause),
        ),
      );
    while (true) {
      const now = yield* Clock.currentTimeMillis;
      for (const registration of registrations) yield* run(registration, now);
      yield* Effect.sleep(untilNext(registrations, now));
    }
  });
