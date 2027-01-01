import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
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
// when the host refuses the phone, and otherwise when its scope closes.
const watch = (
  shell: CountsShell,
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
    const target = relayed(
      { hostKey: paired.hostKey, routes: paired.routes },
      { deviceId: paired.deviceId, token: paired.token },
    );
    const random = shell.random ?? Math.random;
    const wake = yield* PubSub.subscribe(online);
    const answers = yield* Ref.make(0);
    const answered = (attention: ReturnType<typeof attentionOf>) =>
      Effect.andThen(
        Ref.update(answers, (n) => n + 1),
        set(() => ({ _tag: "Connected", attention })),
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
    let endedAt: number | null = null;
    for (;;) {
      const opened = yield* Clock.currentTimeMillis;
      let live = false;
      const outcome = yield* Effect.gen(function* () {
        const { client, closed } = yield* target.open;
        live = true;
        const read = Effect.gen(function* () {
          const values = yield* client.subscribe(ATTENTION, {});
          yield* Stream.runForEach(values, (json) =>
            Effect.andThen(
              Effect.sync(() => {
                failures = 0;
                endedAt = null;
              }),
              answered(attentionOf(json)),
            ),
          );
        }).pipe(
          // A pico from before the stream, or a host that refuses it: connected, and asked no more on this connection.
          Effect.catchTag("ActionFailed", () => Effect.andThen(answered(null), Effect.never)),
        );
        yield* Effect.raceFirst(read, closed);
      }).pipe(Effect.scoped, Effect.result);
      const ended = yield* Clock.currentTimeMillis;
      if (
        Result.isFailure(outcome) &&
        "failure" in outcome.failure &&
        (outcome.failure.failure === "refused" || outcome.failure.failure === "expired")
      ) {
        yield* set(() => ({ _tag: "Refused" }));
        yield* Effect.ignore(shell.unpair(hostId, paired.token));
        return;
      }
      const lived = ended - opened;
      const wasLive = live && lived >= Duration.toMillis(WORTH_KEEPING);
      if (live && endedAt === null) {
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
      } else if (!live && endedAt !== null) {
        const since = endedAt;
        yield* set((line) => (line?._tag === "Connected" ? { _tag: "Offline", since } : undefined));
      }
      const seconds =
        wasLive && failures === 0
          ? 0
          : (BACKOFF_SECONDS[Math.min(failures, BACKOFF_SECONDS.length - 1)] ?? 30) *
            (1 + random() / 4);
      failures += 1;
      const woke = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(Duration.seconds(seconds)), false),
        Effect.as(PubSub.take(wake), true),
      );
      if (woke) failures = 0;
    }
  });

// The connections of the app's own page for counts: one for each paired host, ever, while the app is in front, and the
// line each host shows. A host's line outlives its connection, so coming back from the background keeps the looks.
export const Counts = (shell: CountsShell) =>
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
      for (const { pairing } of read.pairings) {
        const paired = pairedOf(pairing);
        if (paired !== undefined && read.front) wanted.set(keyOf(paired), paired);
      }
      // A connection that is slow to close delays no other host: the host's next connection waits for it instead.
      for (const [key, { hostId, fiber }] of running) {
        if (wanted.has(key)) continue;
        running.delete(key);
        closing.set(hostId, yield* Effect.forkScoped(Fiber.interrupt(fiber)));
      }
      for (const [hostId] of started) {
        if (listed.has(hostId)) continue;
        started.delete(hostId);
        yield* SubscriptionRef.update(lines, ({ [hostId]: _gone, ...rest }) => rest);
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
            Effect.scoped(watch(shell, lines, online, paired)),
          ),
        );
        running.set(key, { hostId: paired.hostId, fiber });
      }
    });
    yield* Effect.forkScoped(
      Stream.runForEach(Stream.concat(Stream.make(undefined), shell.changes), () =>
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
