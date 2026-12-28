import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { encode } from "./end.ts";
import { labelOf } from "./label/label.ts";
import type { Engine } from "./engine.ts";
import type { Schedule } from "./feed/views.ts";
import type { CronEntry, Crons, Registration } from "./registration.ts";
import type { Store } from "./store.ts";

// A timer may stand still while the machine sleeps, so the loop reads the clock at least this often.
const longestSleep = Duration.toMillis(Duration.minutes(1));
const askLimit = Duration.seconds(10);

type Timed = Registration & { readonly crons: Crons };

type Asked = { readonly answer: ReadonlyArray<CronEntry> } | { readonly failed: string };

const comes = (expression: unknown) => {
  try {
    Cron.next(Cron.parseUnsafe(expression as string));
    return true;
  } catch {
    return false;
  }
};

const checked = (entries: ReadonlyArray<CronEntry>): Asked => {
  try {
    for (const { expression } of entries)
      if (!comes(expression))
        return { failed: `the expression "${expression}" does not parse or never comes due` };
    return { answer: entries };
  } catch {
    return { failed: "it did not answer a list of crons" };
  }
};

const same = (a: ReadonlyArray<string> | null | undefined, b: ReadonlyArray<string> | null) =>
  a === b ||
  (a != null && b != null && a.length === b.length && a.every((each, n) => each === b[n]));

const keyOf = (expressions: ReadonlyArray<string>) =>
  JSON.stringify([...new Set(expressions)].toSorted());

const latestDue = (entries: ReadonlyArray<CronEntry>, after: number, now: number) =>
  entries
    // Cron.prev answers only times before the one it gets.
    .map(({ expression, payload }) => ({
      due: Cron.prev(Cron.parseUnsafe(expression), now + 1),
      payload,
    }))
    .filter(({ due }) => due.getTime() > after)
    .toSorted((a, b) => b.due.getTime() - a.due.getTime())[0];

const nextDue = (expressions: ReadonlyArray<string>, now: number) =>
  expressions.length === 0
    ? null
    : Math.min(
        ...expressions.map((expression) => Cron.next(Cron.parseUnsafe(expression), now).getTime()),
      );

export const openCrons = (
  store: Store,
  engine: Engine,
  registrations: ReadonlyMap<string, Registration>,
) =>
  Effect.gen(function* () {
    const timed = [...registrations.values()].filter(
      (registration): registration is Timed => registration.crons !== undefined,
    );
    const answers = new Map<string, ReadonlyArray<string> | null>();
    const failures = new Map<string, string>();
    const firstKnown = new Map<string, number>();
    const busy = new Set<string>();
    const again = new Set<string>();
    const kick = yield* Queue.sliding<void>(1);

    // A start that finds an automation off, or without a crons function, ends its counting here, so that a
    // later start with the crons on counts from then and does not run what was missed in between.
    yield* store
      .settle(
        [...registrations.values()].map(({ workflow, crons, cronsOn }) => ({
          automation: workflow._tag,
          scheduled: crons !== undefined,
          cronsOn,
        })),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logError("the counting of the crons could not be settled at the start", cause),
        ),
      );

    const schedule: Schedule = (automation, chosen, now) => {
      const registration = registrations.get(automation);
      const cronsOn = chosen ?? registration?.cronsOn ?? true;
      const crons = registration?.crons === undefined ? [] : (answers.get(automation) ?? null);
      return { crons, cronsOn, next: cronsOn && crons !== null ? nextDue(crons, now) : null };
    };

    const changed = Effect.andThen(store.due, Queue.offer(kick, undefined));

    const learn = (automation: string, answer: ReadonlyArray<string> | null) =>
      Effect.suspend(() => {
        const before = answers.get(automation);
        answers.set(automation, answer);
        return same(before, answer) ? Effect.void : changed;
      });

    // The function runs on a fiber of its own, so the limit holds also when it ignores an interrupt.
    const ask = (registration: Timed) =>
      Effect.gen(function* () {
        const done = yield* Deferred.make<Asked>();
        const fiber = yield* Effect.forkDetach(
          Effect.suspend(registration.crons).pipe(
            Effect.map(checked),
            Effect.catchCause((cause) => Effect.succeed<Asked>({ failed: Cause.pretty(cause) })),
            Effect.flatMap((asked) => Deferred.succeed(done, asked)),
          ),
          { startImmediately: true },
        );
        return yield* Deferred.await(done).pipe(
          Effect.timeoutOrElse({
            duration: askLimit,
            orElse: () =>
              Effect.succeed<Asked>({
                failed: `it did not answer in ${Duration.toSeconds(askLimit)} seconds`,
              }),
          }),
          Effect.ensuring(Effect.asVoid(Effect.forkDetach(Fiber.interrupt(fiber)))),
        );
      });

    const evaluate = (registration: Timed) =>
      Effect.gen(function* () {
        const { workflow } = registration;
        const automation = workflow._tag;
        const askedAt = yield* Clock.currentTimeMillis;
        const asked = yield* ask(registration);
        if ("failed" in asked) {
          yield* learn(automation, null);
          if (failures.get(automation) !== asked.failed) {
            failures.set(automation, asked.failed);
            yield* Effect.logError(
              `the crons of ${automation} are not read, so no cron run starts for now: ${asked.failed}`,
            );
          }
          return;
        }
        if (failures.delete(automation))
          yield* Effect.logInfo(`the crons of ${automation} are read again`);
        const entries = asked.answer;
        const expressions = entries.map(({ expression }) => expression);
        yield* learn(automation, expressions);
        const now = yield* Clock.currentTimeMillis;
        if (!firstKnown.has(automation)) firstKnown.set(automation, askedAt);
        const key = keyOf(expressions);
        const from = yield* store.countFor(
          automation,
          key,
          registration.cronsOn,
          firstKnown.get(automation) ?? askedAt,
          now,
        );
        if (from === null) return;
        const next = latestDue(entries, from, now);
        if (next === undefined) return;
        const counting = { automation, from, key };
        const id = `${automation}@${next.due.toISOString()}`;
        const { made, payload } = yield* Effect.suspend(() => {
          const made = next.payload(new Date(next.due));
          return Effect.map(encode(workflow.payloadSchema, made), (payload) => ({ made, payload }));
        }).pipe(Effect.onError(() => store.skipDue(counting, next.due.getTime())));
        const execution = {
          id,
          automation,
          parent: null,
          label: labelOf(registration, made, id),
          compensates: false,
          payload,
          started: now,
        };
        let saved = "stale" as "saved" | "skipped" | "stale";
        const save = Effect.map(
          store.insertDue(execution, next.due.getTime(), counting),
          (result) => {
            saved = result;
            return result === "saved";
          },
        );
        yield* engine.begin(workflow, execution, save);
        if (saved === "skipped")
          yield* Effect.logInfo(`${id} is skipped: the cron run before it has not ended`);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`the cron run of ${registration.workflow._tag} did not start`, cause),
        ),
      );

    const wake = (registration: Timed) =>
      Effect.suspend(() => {
        const automation = registration.workflow._tag;
        if (busy.has(automation)) {
          again.add(automation);
          return Effect.void;
        }
        busy.add(automation);
        return Effect.asVoid(
          Effect.forkChild(
            Effect.ensuring(
              Effect.gen(function* () {
                do {
                  again.delete(automation);
                  yield* evaluate(registration);
                } while (again.has(automation));
              }),
              Effect.sync(() => busy.delete(automation)),
            ),
            { startImmediately: true },
          ),
        );
      });

    const nextOfTimed = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const chosen = yield* store.chosen;
      return Math.min(
        ...timed.map(
          ({ workflow }) =>
            schedule(workflow._tag, chosen.get(workflow._tag), now).next ?? Infinity,
        ),
      );
    }).pipe(Effect.catchCause(() => Effect.succeed(Infinity)));

    // A timer may stand still while the machine sleeps, so it reads the clock at least every longestSleep.
    const sleepTo = (due: number) =>
      Effect.gen(function* () {
        if (due === Infinity) return yield* Effect.never;
        while (true) {
          const before = yield* Clock.currentTimeMillis;
          yield* Effect.sleep(Math.max(1, Math.min(longestSleep, due - before)));
          if ((yield* Clock.currentTimeMillis) >= due) return;
        }
      });

    const sleepUntilNext = Effect.gen(function* () {
      while (true) {
        const now = yield* Clock.currentTimeMillis;
        const due = yield* nextOfTimed;
        const slept = yield* Queue.take(kick).pipe(
          Effect.as(false),
          Effect.timeoutOrElse({
            duration: Math.max(1, Math.min(longestSleep, due - now)),
            orElse: () => Effect.succeed(true),
          }),
        );
        if (slept) return;
      }
    });

    return {
      timed: timed.length > 0,
      schedule,
      // Asks every crons function again at each due time, and at least once a minute. A run is made for the
      // latest due time since the last one recorded. That one rule covers a due time that just came, one
      // missed while pico was off, and one missed while the machine slept.
      run: Effect.gen(function* () {
        while (true) {
          for (const registration of timed) yield* wake(registration);
          yield* sleepUntilNext;
        }
      }),
      wakeAtDue: (wakeReaders: Effect.Effect<void>) =>
        Stream.runDrain(
          store
            .dueChanges(nextOfTimed)
            .pipe(
              Stream.switchMap((due) =>
                Stream.fromEffect(Effect.andThen(sleepTo(due), wakeReaders)),
              ),
            ),
        ),
      setCrons: (automation: string, on: boolean) =>
        Effect.gen(function* () {
          const registration = registrations.get(automation);
          if (registration === undefined) return false;
          yield* store.setCrons(
            automation,
            on,
            registration.cronsOn,
            yield* Clock.currentTimeMillis,
          );
          yield* Queue.offer(kick, undefined);
          return true;
        }),
    };
  });

export type CronsLoop = Effect.Success<ReturnType<typeof openCrons>>;
