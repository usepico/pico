import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Exit from "effect/Exit";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Client } from "@usepico/server/protocol";
import { relayed } from "@usepico/ui-page/front-end";
import { Saved } from "../../page/service/which-pico.ts";
import { type Clock as PhoneClock, type CountsView, type Line } from "../api.ts";
import { attentionOf } from "./attention.ts";

const ATTENTION = "pico/sessions/attention";

// What a count connection waits between two tries that fail: 1, 2, 4, 8, 16, then 30 seconds, each with up to a quarter
// more so that hosts behind one relay do not dial in one instant.
const BACKOFF_SECONDS = [1, 2, 4, 8, 16, 30] as const;
// A connection that ends keeps its look until the try that follows it has failed, or this long.
const KEPT_LOOK = Duration.seconds(3);
// A host that has not answered is "Connecting…", or whatever it looked like before, for this long.
const FIRST_ANSWER = Duration.seconds(5);
// A connection that lived less than this is a failed try, whatever it said: a host that answers and hangs up again
// cannot make the phone dial faster than the backoff.
const WORTH_KEEPING = Duration.seconds(5);
// A try that has had no answer from the host this long ends, and the next follows by the backoff.
const FIRST_TRY = Duration.seconds(15);
// At most this often a change reaches the views and the host pages.
const UPDATE_EVERY = Duration.millis(250);
// The waits of the views show in whole minutes.
const CLOCK_EVERY = Duration.seconds(15);

interface Pairing {
  readonly hostId: string;
  readonly pairing: string;
}

// What the service asks of the app. The pairings come from the app's own page's native call and carry tokens, which stay
// in this service.
export interface CountsShell {
  readonly pairings: Effect.Effect<
    {
      readonly front: boolean;
      readonly clock: PhoneClock;
      readonly pairings: ReadonlyArray<Pairing>;
    },
    string
  >;
  // Ends each time the list or whether the app is in front may have changed.
  readonly changes: Stream.Stream<void>;
  // Saves that pico no longer accepts the pairing with this token, as the host's own page does.
  readonly unpair: (hostId: string, token: string) => Effect.Effect<void, string>;
  // Ends each time the phone is online again.
  readonly online: Stream.Stream<void>;
  // Says how many sessions wait on each host that is connected, for the pages of the other hosts.
  readonly tell: (waiting: Readonly<Record<string, number>>) => Effect.Effect<void, string>;
  // A number in [0, 1) for the jitter of a retry.
  readonly random?: () => number;
}

// What the service needs of a connection to a host. The relay is the external boundary: the tests dial through their own.
export interface Connection {
  readonly client: Pick<Client, "subscribe">;
  readonly closed: Effect.Effect<unknown>;
}

export type Dial = (paired: typeof Saved.Type & { readonly _tag: "Paired" }) => {
  readonly open: Effect.Effect<Connection, { readonly failure: string }, Scope.Scope>;
};

// The page is one for all hosts, and it parses what a host sends: a host that sends more than this ends its own connection.
const BUDGET = { bytes: 2_000_000, within: Duration.seconds(10) };

const relay: Dial = (paired) =>
  relayed(
    { hostKey: paired.hostKey, routes: paired.routes },
    { deviceId: paired.deviceId, token: paired.token },
    BUDGET,
  );

type Lines = Readonly<Record<string, Line>>;

const sameLine = (a: Line | undefined, b: Line) => JSON.stringify(a) === JSON.stringify(b);

const keyOf = (paired: typeof Saved.Type & { readonly _tag: "Paired" }) => {
  let hash = 2166136261;
  for (const char of paired.token) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return `${paired.hostId} ${paired.deviceId} ${hash.toString(16)}`;
};

const pairedOf = (text: string) => {
  const decoded = Schema.decodeOption(Saved)(text);
  return decoded._tag === "Some" && decoded.value._tag === "Paired" ? decoded.value : undefined;
};

export const waitingOf = (line: Line | undefined) =>
  line?._tag === "Connected" && line.attention !== null ? line.attention.waiting.length : 0;

// One host's connection for counts: dials, asks once for the attention stream, and keeps the host's line right. It ends
// when the host refuses the phone, and otherwise when its scope closes. Whatever goes wrong below the value level, a
// frame that is no answer included, is a connection that ended badly.
const watch = (
  shell: CountsShell,
  dial: Dial,
  lines: SubscriptionRef.SubscriptionRef<Lines>,
  online: PubSub.PubSub<void>,
  paired: typeof Saved.Type & { readonly _tag: "Paired" },
) =>
  Effect.gen(function* () {
    const { hostId } = paired;
    const set = (next: (line: Line | undefined) => Line | undefined) =>
      SubscriptionRef.update(lines, (now) => {
        const line = next(now[hostId]);
        if (line === undefined || sameLine(now[hostId], line)) return now;
        return { ...now, [hostId]: line };
      });
    const target = dial(paired);
    const random = shell.random ?? Math.random;
    const answers = yield* Ref.make(0);
    let endedAt: number | null = null;
    // The one place where a host has answered: its line is live again, and a later loss is a new one.
    const answered = (attention: ReturnType<typeof attentionOf>) =>
      Effect.andThen(
        Ref.update(answers, (n) => n + 1),
        Effect.andThen(
          Effect.sync(() => {
            endedAt = null;
          }),
          set(() => ({ _tag: "Connected", attention })),
        ),
      );
    // A look that was kept from before is only kept until the host answers.
    yield* Effect.forkScoped(
      Effect.sleep(FIRST_ANSWER).pipe(
        Effect.andThen(Ref.get(answers)),
        Effect.flatMap((n) =>
          n > 0
            ? Effect.void
            : set((line) =>
                line?._tag === "Connecting" || line?._tag === "Connected"
                  ? { _tag: "Offline", since: null }
                  : undefined,
              ),
        ),
      ),
    );
    let failures = 0;
    for (;;) {
      let liveSince = null as number | null;
      const answeredBefore = yield* Ref.get(answers);
      const exit = yield* Effect.gen(function* () {
        const { client, closed } = yield* target.open;
        liveSince = yield* Clock.currentTimeMillis;
        const read = Effect.gen(function* () {
          const values = yield* client.subscribe(ATTENTION, {});
          yield* Stream.runForEach(values, (json) => answered(attentionOf(json)));
        }).pipe(
          // A pico from before the stream, or a host that refuses it: connected, and asked no more on this connection. Any
          // other failure of the stream is a connection that ended badly.
          Effect.catchTag("ActionFailed", (failed) =>
            failed.reason._tag === "Invalid" || failed.reason._tag === "Denied"
              ? Effect.andThen(answered(null), Effect.never)
              : Effect.fail(failed),
          ),
        );
        // A host that holds the connection and never answers ends the try, which the backoff then spaces.
        const silent = Effect.sleep(FIRST_TRY).pipe(
          Effect.andThen(Ref.get(answers)),
          Effect.flatMap((n) => (n > answeredBefore ? Effect.never : Effect.void)),
        );
        yield* Effect.raceFirst(Effect.raceFirst(read, closed), silent);
      }).pipe(Effect.scoped, Effect.exit);
      const ended = yield* Clock.currentTimeMillis;
      if (Exit.isFailure(exit)) {
        const refused = exit.cause.reasons.some(
          (reason) =>
            Cause.isFailReason(reason) &&
            typeof reason.error === "object" &&
            reason.error !== null &&
            "failure" in reason.error &&
            reason.error.failure === "refused",
        );
        if (refused) {
          yield* set(() => ({ _tag: "Refused" }));
          yield* Effect.ignore(shell.unpair(hostId, paired.token));
          return;
        }
      }
      if (liveSince !== null && endedAt === null) {
        endedAt = ended;
        const since = ended;
        const seen = yield* Ref.get(answers);
        yield* Effect.forkScoped(
          Effect.sleep(KEPT_LOOK).pipe(
            Effect.andThen(Ref.get(answers)),
            Effect.flatMap((n) =>
              n === seen
                ? set((line) =>
                    line?._tag === "Connected" ? { _tag: "Offline", since } : undefined,
                  )
                : Effect.void,
            ),
          ),
        );
      } else if (liveSince === null && endedAt !== null) {
        const since = endedAt;
        yield* set((line) => (line?._tag === "Connected" ? { _tag: "Offline", since } : undefined));
      }
      // Only a connection that lived makes the next try follow at once and the backoff start over.
      const answeredNow = (yield* Ref.get(answers)) > answeredBefore;
      const lasted =
        answeredNow && liveSince !== null && ended - liveSince >= Duration.toMillis(WORTH_KEEPING);
      if (lasted) failures = 0;
      const seconds = lasted
        ? 0
        : (BACKOFF_SECONDS[Math.min(failures, BACKOFF_SECONDS.length - 1)] ?? 30) *
          (1 + random() / 4);
      if (!lasted) failures += 1;
      // Only a phone that comes online during the wait ends it.
      const woke = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(Duration.seconds(seconds)), false),
        Effect.as(
          Effect.scoped(Effect.flatMap(PubSub.subscribe(online), (wake) => PubSub.take(wake))),
          true,
        ),
      );
      if (woke) failures = 0;
    }
  });

// The connections of the app's own page for counts: one for each paired host, ever, while the app is in front, and the
// line each host shows. A host's line outlives its connection, so coming back from the background keeps the looks.
export const Counts = (shell: CountsShell, dial: Dial = relay) =>
  Effect.gen(function* () {
    const lines = yield* SubscriptionRef.make<Lines>({});
    const clock = yield* Ref.make<PhoneClock>({ locale: "en-US", hour12: false, timeZone: "UTC" });
    const online = yield* PubSub.unbounded<void>();
    // The connection each key has now, one at most, the ones that are closing, and the key each host's line was started for.
    const running = new Map<
      string,
      { readonly hostId: string; readonly fiber: Fiber.Fiber<void> }
    >();
    const closing = new Map<string, Fiber.Fiber<void>>();
    const started = new Map<string, string>();
    yield* Effect.forkScoped(
      Stream.runForEach(shell.online, () => PubSub.publish(online, undefined)),
    );
    const reconcile = Effect.gen(function* () {
      const read = yield* shell.pairings;
      yield* Ref.set(clock, read.clock);
      const listed = new Set(read.pairings.map(({ hostId }) => hostId));
      const wanted = new Map<string, typeof Saved.Type & { readonly _tag: "Paired" }>();
      const unpaired: Array<string> = [];
      for (const { hostId, pairing } of read.pairings) {
        const paired = pairedOf(pairing);
        if (paired === undefined) unpaired.push(hostId);
        else if (read.front) wanted.set(keyOf(paired), paired);
      }
      // A connection that is slow to close delays no other host: the host's next connection waits for it instead, and
      // for every one that closes before it.
      for (const [key, { hostId, fiber }] of running) {
        if (wanted.has(key)) continue;
        running.delete(key);
        const before = closing.get(hostId);
        const self: { fiber?: Fiber.Fiber<void> } = {};
        self.fiber = yield* Effect.forkScoped(
          Effect.andThen(
            Fiber.interrupt(fiber),
            before === undefined ? Effect.void : Fiber.await(before),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (closing.get(hostId) === self.fiber) closing.delete(hostId);
              }),
            ),
          ),
        );
        closing.set(hostId, self.fiber);
      }
      for (const hostId of Object.keys(yield* SubscriptionRef.get(lines))) {
        if (listed.has(hostId)) continue;
        started.delete(hostId);
        yield* SubscriptionRef.update(lines, ({ [hostId]: _gone, ...rest }) => rest);
      }
      for (const hostId of unpaired) {
        started.delete(hostId);
        yield* SubscriptionRef.update(lines, (now): Lines => ({
          ...now,
          [hostId]: { _tag: "Refused" },
        }));
      }
      for (const [key, paired] of wanted) {
        if (running.has(key)) continue;
        if (started.get(paired.hostId) !== key) {
          started.set(paired.hostId, key);
          yield* SubscriptionRef.update(lines, (now): Lines => ({
            ...now,
            [paired.hostId]: { _tag: "Connecting" },
          }));
        }
        const before = closing.get(paired.hostId);
        const fiber = yield* Effect.forkScoped(
          Effect.andThen(
            before === undefined ? Effect.void : Fiber.await(before),
            Effect.scoped(watch(shell, dial, lines, online, paired)),
          ),
        );
        running.set(key, { hostId: paired.hostId, fiber });
      }
    });
    // Merged, so that the list is heard from the start of the first read: a change during it reads again.
    yield* Effect.forkScoped(
      Stream.runForEach(Stream.merge(Stream.make(undefined), shell.changes), () =>
        Effect.ignore(reconcile),
      ),
    );
    // The latest value, at most four times a second: the buffer keeps the newest while the sleep holds the stream back.
    const views: Stream.Stream<CountsView> = Stream.merge(
      SubscriptionRef.changes(lines),
      Stream.as(Stream.tick(CLOCK_EVERY), undefined),
    ).pipe(
      Stream.mapEffect(() =>
        Effect.all({
          now: Clock.currentTimeMillis,
          clock: Ref.get(clock),
          lines: SubscriptionRef.get(lines),
        }),
      ),
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.tap(() => Effect.sleep(UPDATE_EVERY)),
    );
    return { views, lines };
  });
