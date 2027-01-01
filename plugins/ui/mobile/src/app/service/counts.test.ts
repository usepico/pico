import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { Saved } from "../../page/service/which-pico.ts";
import type { Line } from "../api.ts";
import { type CountsShell, Counts, type Dial } from "./counts.ts";

type Attempt =
  | { readonly open: "fails"; readonly failure: string }
  | { readonly open: "hangs" }
  // What the host streams after the handshake, and how the stream goes on.
  | {
      readonly open: "ok";
      readonly items: ReadonlyArray<Schema.Json>;
      readonly after:
        | "holds"
        | "hangsUp"
        | "sendsNonsense"
        | "refusesStream"
        | "deniesStream"
        | "failsStream"
        | "interrupts";
      readonly dialTakes?: Duration.Input;
    };

const quiet: Attempt = { open: "ok", items: [{ running: 0, waiting: [] }], after: "holds" };

// A host with nothing but the client's view of it: the script says what each connection does, and the counters what the
// host would see.
const fakeHost = (script: (attempt: number) => Attempt, closes?: Deferred.Deferred<void>) => {
  const state = { opens: 0, live: 0, peak: 0, asked: 0 };
  const drops: Array<Deferred.Deferred<void>> = [];
  const open: ReturnType<Dial>["open"] = Effect.gen(function* () {
    const attempt = script(state.opens++);
    if (attempt.open === "hangs") return yield* Effect.never;
    if (attempt.open === "fails") return yield* Effect.fail({ failure: attempt.failure });
    if (attempt.dialTakes !== undefined) yield* Effect.sleep(attempt.dialTakes);
    const closed = yield* Deferred.make<void>();
    drops.push(closed);
    state.live += 1;
    state.peak = Math.max(state.peak, state.live);
    yield* Effect.addFinalizer(() =>
      Effect.andThen(
        closes === undefined ? Effect.void : Deferred.await(closes),
        Effect.sync(() => {
          state.live -= 1;
        }),
      ),
    );
    return {
      closed: Deferred.await(closed),
      client: {
        subscribe: () =>
          Effect.suspend(() => {
            state.asked += 1;
            const failing = {
              refusesStream: { _tag: "Invalid", message: "action not found" },
              deniesStream: { _tag: "Denied", message: "not allowed" },
              failsStream: { _tag: "Failed", message: "failed with an unexpected error" },
            }[attempt.after as "refusesStream" | "deniesStream" | "failsStream"];
            if (failing !== undefined)
              return Effect.fail({ _tag: "ActionFailed", reason: failing } as never);
            const items = Stream.fromIterable(attempt.items);
            const tail =
              attempt.after === "hangsUp"
                ? Stream.fromEffect(Deferred.succeed(closed, undefined)).pipe(Stream.drain)
                : attempt.after === "sendsNonsense"
                  ? Stream.die("pico/server sent Ready twice")
                  : attempt.after === "interrupts"
                    ? Stream.fromEffect(Effect.interrupt)
                    : Stream.never;
            return Effect.succeed(Stream.concat(items, tail));
          }),
      },
    };
  });
  return {
    open,
    state,
    drop: Effect.suspend(() => Effect.forEach([...drops], (d) => Deferred.succeed(d, undefined))),
  };
};

const idOf = (name: string) => Buffer.from(name).toString("hex").padEnd(64, "0");

const pairingOf = (name: string, token: string) => {
  const hostId = idOf(name);
  return Effect.runSync(
    Schema.encodeEffect(Saved)({
      _tag: "Paired",
      hostId: hostId as never,
      hostKey: new Uint8Array(32),
      hostName: name,
      routes: [{ _tag: "Relay", relay: "wss://relay.example" as never, serverId: hostId as never }],
      deviceId: "device",
      token,
    }),
  );
};

const unpairedOf = (name: string) =>
  Effect.runSync(Schema.encodeEffect(Saved)({ _tag: "Unpaired", hostId: idOf(name) as never }));

const clock = { locale: "en-GB", hour12: false, timeZone: "UTC" };
type Entry = { readonly hostId: string; readonly pairing: string };

const phone = Effect.gen(function* () {
  const pairings = yield* SubscriptionRef.make<{ front: boolean; pairings: ReadonlyArray<Entry> }>({
    front: true,
    pairings: [],
  });
  const online = yield* PubSub.unbounded<void>();
  const unpaired = yield* Ref.make<ReadonlyArray<string>>([]);
  const shell: CountsShell = {
    pairings: Effect.map(SubscriptionRef.get(pairings), (now) => ({ ...now, clock })),
    changes: Stream.as(Stream.drop(SubscriptionRef.changes(pairings), 1), undefined),
    unpair: (hostId, token) => Ref.update(unpaired, (now) => [...now, `${hostId} ${token}`]),
    online: Stream.fromPubSub(online),
    tell: () => Effect.void,
    random: () => 0,
  };
  return {
    shell,
    list: (...entries: ReadonlyArray<Entry>) =>
      SubscriptionRef.update(pairings, (now) => ({ ...now, pairings: entries })),
    front: (front: boolean) => SubscriptionRef.update(pairings, (now) => ({ ...now, front })),
    online,
    unpaired,
  };
});

// Starts the service over fake hosts, by the id the pairing carries.
const setup = (hosts: Readonly<Record<string, ReturnType<typeof fakeHost>>>) =>
  Effect.gen(function* () {
    const phoneOf = yield* phone;
    const dial: Dial = ({ hostId }) => ({
      open: Object.entries(hosts).find(([name]) => idOf(name) === hostId)?.[1].open ?? Effect.never,
    });
    const counts = yield* Counts(phoneOf.shell, dial);
    const line = (hostId: string): Effect.Effect<Line | undefined> =>
      Effect.map(SubscriptionRef.get(counts.lines), (now) => now[idOf(hostId)]);
    return { phoneOf, counts, line };
  });

// Runs the service's fibers on the test clock, a second at a time.
const run = (seconds: number) =>
  Effect.gen(function* () {
    for (let i = 0; i < seconds * 4; i++) yield* TestClock.adjust("250 millis");
  });
const flush = TestClock.adjust("1 millis");

describe("the count connections, over fake hosts", () => {
  it.effect("reads a host's attention, and is connecting before it answers", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const { phoneOf, line } = yield* setup({ harbor, lab: fakeHost(() => quiet) });
      yield* phoneOf.list({ hostId: idOf("lab"), pairing: pairingOf("lab", "t1") });
      yield* flush;
      expect((yield* line("lab"))?._tag).toBe("Connected");
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* flush;
      expect(yield* line("harbor")).toStrictEqual({
        _tag: "Connected",
        attention: { running: 0, waiting: [] },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says Offline with no time for a host that never answered, after 5 seconds and not before",
    () =>
      Effect.gen(function* () {
        const gpu = fakeHost(() => ({ open: "fails", failure: "unreachable" }));
        const { phoneOf, line } = yield* setup({ gpu });
        yield* phoneOf.list({ hostId: idOf("gpu"), pairing: pairingOf("gpu", "t1") });
        yield* flush;
        yield* run(4);
        expect(yield* line("gpu")).toStrictEqual({ _tag: "Connecting" });
        yield* run(1);
        expect(yield* line("gpu")).toStrictEqual({ _tag: "Offline", since: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a lost host's look for 3 seconds, then says when the connection ended; a later try changes nothing",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost((n) => (n === 0 ? quiet : { open: "hangs" }));
        const { phoneOf, line } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* flush;
        yield* run(10);
        const lostAt = yield* Clock.currentTimeMillis;
        yield* harbor.drop;
        yield* flush;
        yield* run(2);
        expect((yield* line("harbor"))?._tag).toBe("Connected");
        yield* run(1);
        expect(yield* line("harbor")).toStrictEqual({ _tag: "Offline", since: lostAt });
        yield* run(60);
        expect(yield* line("harbor")).toStrictEqual({ _tag: "Offline", since: lostAt });
      }).pipe(Effect.scoped),
  );

  it.effect("says Offline at the loss as soon as the try that follows it fails", () =>
    Effect.gen(function* () {
      const harbor = fakeHost((n) => (n === 0 ? quiet : { open: "fails", failure: "unreachable" }));
      const { phoneOf, line } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* flush;
      yield* run(10);
      const lostAt = yield* Clock.currentTimeMillis;
      yield* harbor.drop;
      yield* flush;
      expect(yield* line("harbor")).toStrictEqual({ _tag: "Offline", since: lostAt });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "tries at once after a connection that lived, then 1, 2, 4, 8, 16 and 30 seconds, and starts over when the phone is online",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost((n) =>
          n === 0 ? quiet : { open: "fails", failure: "unreachable" },
        );
        const { phoneOf } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* flush;
        yield* run(10);
        yield* harbor.drop;
        yield* flush;
        // The try that follows a lost connection is at once.
        expect(harbor.state.opens).toBe(2);
        const opensAt: Array<number> = [];
        let seen = harbor.state.opens;
        for (let second = 1; second <= 80; second++) {
          yield* run(1);
          while (seen < harbor.state.opens) {
            opensAt.push(second);
            seen += 1;
          }
        }
        // 1, 2, 4, 8, 16, 30 seconds after the failed try at second 0.
        expect(opensAt.slice(0, 6)).toStrictEqual([1, 3, 7, 15, 31, 61]);
        yield* PubSub.publish(phoneOf.online, undefined);
        yield* flush;
        const opens = harbor.state.opens;
        yield* run(1);
        expect(harbor.state.opens).toBe(opens + 1);
      }).pipe(Effect.scoped),
  );

  it.effect("does not dial faster than the backoff for a host that answers and hangs up", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => ({ ...quiet, after: "hangsUp" }));
      const { phoneOf } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(60);
      // 1, 2, 4, 8, 16 seconds between tries: the seventh would be at second 61.
      expect(harbor.state.opens).toBe(6);
    }).pipe(Effect.scoped),
  );

  it.effect("does not let online events from while it was connected end later waits", () =>
    Effect.gen(function* () {
      const harbor = fakeHost((n) => (n === 0 ? quiet : { open: "fails", failure: "unreachable" }));
      const { phoneOf } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* flush;
      yield* run(10);
      for (let i = 0; i < 5; i++) yield* PubSub.publish(phoneOf.online, undefined);
      yield* flush;
      yield* harbor.drop;
      yield* flush;
      // At once, then 1 second, then 2: the five old events end none of these waits.
      yield* run(1);
      expect(harbor.state.opens).toBe(3);
      yield* run(1);
      expect(harbor.state.opens).toBe(3);
      yield* run(1);
      expect(harbor.state.opens).toBe(4);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps one connection at a time through every replacement of a host's pairing", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const { phoneOf, line } = yield* setup({ harbor });
      for (const token of ["t1", "t2", "t3", "t4"]) {
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", token) });
      }
      yield* run(1);
      expect(harbor.state.peak).toBe(1);
      expect(harbor.state.live).toBe(1);
      expect((yield* line("harbor"))?._tag).toBe("Connected");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps one connection at a time when the old one is slow to close and the pairing is replaced again before the next opens",
    () =>
      Effect.gen(function* () {
        const closes = yield* Deferred.make<void>();
        const harbor = fakeHost(() => quiet, closes);
        const { phoneOf } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* run(1);
        for (const token of ["t2", "t3", "t4"]) {
          yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", token) });
          yield* flush;
        }
        yield* run(5);
        expect(harbor.state).toMatchObject({ peak: 1, opens: 1 });
        yield* Deferred.succeed(closes, undefined);
        yield* run(5);
        expect(harbor.state).toMatchObject({ peak: 1, live: 1, opens: 2 });
      }).pipe(Effect.scoped),
  );

  it.effect("ends a removed host's connection and line, and opens one again on Undo", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const lab = fakeHost(() => quiet);
      const { phoneOf, line } = yield* setup({ harbor, lab });
      const harborEntry = { hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") };
      const labEntry = { hostId: idOf("lab"), pairing: pairingOf("lab", "t1") };
      yield* phoneOf.list(harborEntry, labEntry);
      yield* run(1);
      yield* phoneOf.list(labEntry);
      yield* run(1);
      expect(harbor.state.live).toBe(0);
      expect(yield* line("harbor")).toBeUndefined();
      yield* phoneOf.list(harborEntry, labEntry);
      yield* run(1);
      expect(harbor.state).toMatchObject({ live: 1, peak: 1, opens: 2 });
      expect(lab.state).toMatchObject({ live: 1, opens: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "saves a refusal with the token it was refused with, and dials that pairing no more; an expired one is dialed again",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost(() => ({ open: "fails", failure: "refused" }));
        const lab = fakeHost(() => ({ open: "fails", failure: "expired" }));
        const { phoneOf, line } = yield* setup({ harbor, lab });
        yield* phoneOf.list(
          { hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") },
          { hostId: idOf("lab"), pairing: pairingOf("lab", "t9") },
        );
        yield* run(300);
        expect(yield* line("harbor")).toStrictEqual({ _tag: "Refused" });
        expect(harbor.state.opens).toBe(1);
        expect(yield* Ref.get(phoneOf.unpaired)).toStrictEqual([`${idOf("harbor")} t1`]);
        expect(lab.state.opens).toBeGreaterThan(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "closes every connection in the background, keeps the looks, and opens again in front",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost(() => quiet);
        const { phoneOf, line } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* run(1);
        const before = yield* line("harbor");
        yield* phoneOf.front(false);
        yield* run(1);
        expect(harbor.state.live).toBe(0);
        yield* run(120);
        expect(yield* line("harbor")).toStrictEqual(before);
        yield* phoneOf.front(true);
        yield* run(1);
        expect(harbor.state).toMatchObject({ live: 1, opens: 2, peak: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns a look kept from before the background into Offline when the host does not answer within 5 seconds",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost((n) =>
          n === 0 ? quiet : { open: "fails", failure: "unreachable" },
        );
        const { phoneOf, line } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* run(1);
        yield* phoneOf.front(false);
        yield* run(1);
        yield* phoneOf.front(true);
        yield* run(4);
        expect((yield* line("harbor"))?._tag).toBe("Connected");
        yield* run(1);
        expect(yield* line("harbor")).toStrictEqual({ _tag: "Offline", since: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "treats a defect of the connection as a connection that ended badly: no count, a try again, no other host touched",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost((n) => (n === 0 ? { ...quiet, after: "sendsNonsense" } : quiet));
        const lab = fakeHost(() => quiet);
        const { phoneOf, line } = yield* setup({ harbor, lab });
        yield* phoneOf.list(
          { hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") },
          { hostId: idOf("lab"), pairing: pairingOf("lab", "t1") },
        );
        yield* run(5);
        expect(harbor.state.opens).toBeGreaterThan(1);
        expect(harbor.state.live).toBe(1);
        expect(yield* line("harbor")).toMatchObject({ _tag: "Connected" });
        expect(lab.state).toMatchObject({ opens: 1, live: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Connected with no count for a pico that refuses the stream, and asks it once on that connection",
    () =>
      Effect.gen(function* () {
        const old = fakeHost(() => ({ open: "ok", items: [], after: "refusesStream" }));
        const { phoneOf, line } = yield* setup({ old });
        yield* phoneOf.list({ hostId: idOf("old"), pairing: pairingOf("old", "t1") });
        yield* run(30);
        expect(yield* line("old")).toStrictEqual({ _tag: "Connected", attention: null });
        expect(old.state).toMatchObject({ asked: 1, opens: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says when an older pico's connection ended, by the last loss and not the first, and tries at once again",
    () =>
      Effect.gen(function* () {
        const old = fakeHost((n) =>
          n < 2
            ? { open: "ok", items: [], after: "refusesStream" }
            : { open: "fails", failure: "unreachable" },
        );
        const { phoneOf, line } = yield* setup({ old });
        yield* phoneOf.list({ hostId: idOf("old"), pairing: pairingOf("old", "t1") });
        yield* run(10);
        yield* old.drop;
        yield* flush;
        yield* run(1);
        // It answered again on the second connection, which lived.
        expect(old.state.opens).toBe(2);
        yield* run(10);
        const secondLoss = yield* Clock.currentTimeMillis;
        yield* old.drop;
        yield* flush;
        expect(old.state.opens).toBe(3);
        yield* run(4);
        expect(yield* line("old")).toStrictEqual({ _tag: "Offline", since: secondLoss });
      }).pipe(Effect.scoped),
  );

  it.effect("lets a host's view change at most four times a second", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const { phoneOf, counts } = yield* setup({ harbor });
      const seen = yield* Ref.make(0);
      yield* Effect.forkScoped(
        Stream.runForEach(counts.views, () => Ref.update(seen, (n) => n + 1)),
      );
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      for (let i = 0; i < 20; i++) {
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", `t${i}`) });
        yield* TestClock.adjust("50 millis");
      }
      yield* TestClock.adjust("1 second");
      expect(yield* Ref.get(seen)).toBeLessThanOrEqual(6);
      expect(yield* Ref.get(seen)).toBeGreaterThan(1);
    }).pipe(Effect.scoped),
  );

  it.effect("tries again, with the backoff, after an interruption inside the connection", () =>
    Effect.gen(function* () {
      const harbor = fakeHost((n) => (n === 0 ? { ...quiet, after: "interrupts" } : quiet));
      const { phoneOf, line } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(3);
      expect(harbor.state.opens).toBe(2);
      expect(yield* line("harbor")).toMatchObject({ _tag: "Connected" });
    }).pipe(Effect.scoped),
  );

  it.effect("says Refused for a listed host whose own page saved that pico unpaired it", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => ({
        ...quiet,
        items: [{ running: 0, waiting: [{ session: "s1", since: 1, about: "Yes?" }] }],
      }));
      const { phoneOf, line } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(1);
      expect((yield* line("harbor"))?._tag).toBe("Connected");
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: unpairedOf("harbor") });
      yield* run(1);
      expect(yield* line("harbor")).toStrictEqual({ _tag: "Refused" });
      expect(harbor.state.live).toBe(0);
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(1);
      expect(yield* line("harbor")).toMatchObject({ _tag: "Connected" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "counts a connection from the moment it is open: a long dial and a hang-up is a failed try",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost(() => ({ ...quiet, after: "hangsUp", dialTakes: "6 seconds" }));
        const { phoneOf } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* run(6);
        expect(harbor.state.opens).toBe(1);
        yield* run(1);
        expect(harbor.state.opens).toBe(2);
      }).pipe(Effect.scoped),
  );
  it.effect(
    "says Connected with no count for a host that denies the stream, as for one that lacks it",
    () =>
      Effect.gen(function* () {
        const closed = fakeHost(() => ({ open: "ok", items: [], after: "deniesStream" }));
        const { phoneOf, line } = yield* setup({ closed });
        yield* phoneOf.list({ hostId: idOf("closed"), pairing: pairingOf("closed", "t1") });
        yield* run(30);
        expect(yield* line("closed")).toStrictEqual({ _tag: "Connected", attention: null });
        expect(closed.state).toMatchObject({ asked: 1, opens: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "treats a stream that failed on the host, not for lack of the action, as a connection that ended badly and asks again",
    () =>
      Effect.gen(function* () {
        const harbor = fakeHost((n) => (n === 0 ? { ...quiet, after: "failsStream" } : quiet));
        const { phoneOf, line } = yield* setup({ harbor });
        yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
        yield* run(3);
        expect(harbor.state).toMatchObject({ opens: 2, asked: 2, live: 1 });
        expect(yield* line("harbor")).toMatchObject({
          _tag: "Connected",
          attention: { running: 0 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends a try that the host never answered after 15 seconds, and dials again by the backoff: 1, then 2 seconds",
    () =>
      Effect.gen(function* () {
        const mute = fakeHost(() => ({ open: "ok", items: [], after: "holds" }));
        const { phoneOf } = yield* setup({ mute });
        yield* phoneOf.list({ hostId: idOf("mute"), pairing: pairingOf("mute", "t1") });
        yield* run(14);
        expect(mute.state).toMatchObject({ opens: 1, live: 1 });
        yield* run(1);
        expect(mute.state).toMatchObject({ opens: 1, live: 0 });
        yield* run(1);
        expect(mute.state.opens).toBe(2);
        yield* run(15);
        expect(mute.state.opens).toBe(2);
        yield* run(1);
        expect(mute.state.opens).toBe(2);
        yield* run(2);
        expect(mute.state.opens).toBe(3);
      }).pipe(Effect.scoped),
  );

  it.effect("does not end a try that was answered, however long it is quiet afterwards", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const { phoneOf } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(120);
      expect(harbor.state).toMatchObject({ opens: 1, live: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect("hears a change of the list that comes while the first read is still going", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const phoneOf = yield* phone;
      const reading = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let reads = 0;
      const slow: CountsShell = {
        ...phoneOf.shell,
        pairings: Effect.gen(function* () {
          const taken = yield* phoneOf.shell.pairings;
          if (reads++ === 0) {
            yield* Deferred.succeed(reading, undefined);
            yield* Deferred.await(release);
          }
          return taken;
        }),
      };
      const counts = yield* Counts(slow, () => ({ open: harbor.open }));
      yield* Deferred.await(reading);
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* Deferred.succeed(release, undefined);
      yield* run(1);
      expect(harbor.state.live).toBe(1);
      expect((yield* SubscriptionRef.get(counts.lines))[idOf("harbor")]?._tag).toBe("Connected");
    }).pipe(Effect.scoped),
  );

  it.effect("drops the line of a host that was unpaired and then removed from the list", () =>
    Effect.gen(function* () {
      const harbor = fakeHost(() => quiet);
      const { phoneOf, line } = yield* setup({ harbor });
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: pairingOf("harbor", "t1") });
      yield* run(1);
      yield* phoneOf.list({ hostId: idOf("harbor"), pairing: unpairedOf("harbor") });
      yield* run(1);
      expect(yield* line("harbor")).toStrictEqual({ _tag: "Refused" });
      yield* phoneOf.list();
      yield* run(1);
      expect(yield* line("harbor")).toBeUndefined();
    }).pipe(Effect.scoped),
  );
});
