import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { pairThrough } from "@usepico/ui-page/front-end";
import { localRelay, picoBehind } from "@usepico/ui-page/testing/relay";
import { Saved } from "../../page/service/which-pico.ts";
import { attentionPico } from "../../../test/attention-pico.ts";
import { type CountsShell, Counts } from "./counts.ts";

// Real time, not the test clock: sockets and a restarting pico take it.
const turn = Effect.andThen(
  Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 2))),
  TestClock.adjust("10 millis"),
);
const settled = <A>(read: Effect.Effect<A>, check: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 8000; i++) {
      const value = yield* read;
      if (check(value)) return value;
      yield* turn;
    }
    return yield* Effect.die(`never settled: ${JSON.stringify(yield* read)}`);
  });

const clock = { locale: "en-GB", hour12: false };

// One phone with the list of hosts it keeps, behind the app's own page's native calls.
const phone = Effect.gen(function* () {
  const pairings = yield* SubscriptionRef.make<{
    readonly front: boolean;
    readonly pairings: ReadonlyArray<{ readonly hostId: string; readonly pairing: string }>;
  }>({ front: true, pairings: [] });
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
    list: (...texts: ReadonlyArray<{ readonly hostId: string; readonly pairing: string }>) =>
      SubscriptionRef.update(pairings, (now) => ({ ...now, pairings: texts })),
    front: (front: boolean) => SubscriptionRef.update(pairings, (now) => ({ ...now, front })),
    online,
    unpaired,
  };
});

// A pico behind a relay, paired with, and what the phone keeps of that pairing.
const host = (relay: { readonly url: string }) =>
  Effect.gen(function* () {
    const attention = yield* attentionPico;
    const pico = yield* picoBehind(relay.url, [attention.beside]);
    const { secret, ...route } = yield* pico.offer;
    const credential = yield* pairThrough(route, { secret, deviceName: "test phone" });
    const pairing = yield* Schema.encodeEffect(Saved)({ _tag: "Paired", ...route, ...credential });
    return { pico, attention, entry: { hostId: credential.hostId, pairing }, token: credential.token };
  });

const waiting = (session: string, since: number, about: string | null = null) => ({ session, since, about });

describe("the count connections of the app's own page", () => {
  it.effect(
    "shows what a host's pico streams, once for each change, with no touch, and keeps one connection for the host",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const connecting = yield* settled(SubscriptionRef.get(counts.lines), (now) => now[harbor.entry.hostId] !== undefined);
        expect(connecting[harbor.entry.hostId]).toStrictEqual({ _tag: "Connecting" });

        const seen = yield* settled(SubscriptionRef.get(counts.lines), (now) => now[harbor.entry.hostId]?._tag === "Connected");
        expect(seen[harbor.entry.hostId]).toStrictEqual({ _tag: "Connected", attention: { running: 0, waiting: [] } });

        yield* harbor.attention.set({ running: 1, waiting: [waiting("01S1", 1000, "Publish 2026.1231.1 to npm?")] });
        const one = yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[harbor.entry.hostId];
          return line?._tag === "Connected" && line.attention?.waiting.length === 1;
        });
        expect(one[harbor.entry.hostId]).toStrictEqual({
          _tag: "Connected",
          attention: { running: 1, waiting: [waiting("01S1", 1000, "Publish 2026.1231.1 to npm?")] },
        });
        // The list changed ten times with nothing new for this host: still one connection, asked once.
        for (let i = 0; i < 10; i++) yield* phoneOf.list(harbor.entry);
        yield* TestClock.adjust("1 second");
        yield* turn;
        expect(harbor.attention.state).toMatchObject({ live: 1, asked: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a host's look for 3 seconds after its connection ended, then says when it ended, and shows it again once it answers",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const id = harbor.entry.hostId;
        yield* harbor.attention.set({ running: 0, waiting: [waiting("01S1", 1000)] });
        yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[id];
          return line?._tag === "Connected" && line.attention?.waiting.length === 1;
        });
        const stoppedAt = yield* Clock.currentTimeMillis;
        yield* harbor.pico.stop;
        yield* TestClock.adjust("2 seconds");
        yield* turn;
        const kept = (yield* SubscriptionRef.get(counts.lines))[id];
        expect(kept).toMatchObject({ _tag: "Connected", attention: { waiting: [{ session: "01S1" }] } });
        yield* TestClock.adjust("1 second");
        const offline = yield* settled(SubscriptionRef.get(counts.lines), (now) => now[id]?._tag === "Offline");
        expect(offline[id]).toStrictEqual({ _tag: "Offline", since: stoppedAt });

        // While it is offline, tries that fail change nothing.
        yield* TestClock.adjust("20 seconds");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual({ _tag: "Offline", since: stoppedAt });

        yield* harbor.pico.start;
        for (let i = 0; i < 60; i++) {
          if ((yield* SubscriptionRef.get(counts.lines))[id]?._tag === "Connected") break;
          yield* TestClock.adjust("1 second");
          yield* turn;
          yield* turn;
        }
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toMatchObject({ _tag: "Connected" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "closes every connection when the app leaves the front and keeps each host's look, and opens one for each host again when it is back",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const id = harbor.entry.hostId;
        yield* harbor.attention.set({ running: 0, waiting: [waiting("01S1", 1000)] });
        const before = yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[id];
          return line?._tag === "Connected" && line.attention?.waiting.length === 1;
        });

        yield* phoneOf.front(false);
        yield* settled(Effect.sync(() => harbor.attention.state.live), (live) => live === 0);
        yield* TestClock.adjust("1 minute");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual(before[id]);

        yield* phoneOf.front(true);
        yield* settled(Effect.sync(() => harbor.attention.state.live), (live) => live === 1);
        expect(harbor.attention.state).toMatchObject({ asked: 2, peak: 1 });
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual(before[id]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Offline, with no time, for a look that was kept from before the app left the front when the host does not answer within 5 seconds",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const id = harbor.entry.hostId;
        yield* settled(SubscriptionRef.get(counts.lines), (now) => now[id]?._tag === "Connected");
        yield* phoneOf.front(false);
        yield* settled(Effect.sync(() => harbor.attention.state.live), (live) => live === 0);
        yield* harbor.pico.stop;
        yield* phoneOf.front(true);
        yield* TestClock.adjust("4 seconds");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]?._tag).toBe("Connected");
        yield* TestClock.adjust("1 second");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual({ _tag: "Offline", since: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "connects to a pico from before the stream with no count and no error, and does not ask it again",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const { secret, ...route } = yield* pico.offer;
        const credential = yield* pairThrough(route, { secret, deviceName: "test phone" });
        const entry = {
          hostId: credential.hostId,
          pairing: yield* Schema.encodeEffect(Saved)({ _tag: "Paired", ...route, ...credential }),
        };
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(entry);
        yield* settled(SubscriptionRef.get(counts.lines), (now) => now[entry.hostId]?._tag === "Connected");
        expect((yield* SubscriptionRef.get(counts.lines))[entry.hostId]).toStrictEqual({ _tag: "Connected", attention: null });
        const dialed = relay.dialed.size;
        yield* TestClock.adjust("2 minutes");
        yield* turn;
        expect(relay.dialed.size).toBe(dialed);
        expect((yield* SubscriptionRef.get(counts.lines))[entry.hostId]).toStrictEqual({ _tag: "Connected", attention: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Connected with no count for a host that sends nonsense, keeps the connection, and counts again when it sends a value",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const id = harbor.entry.hostId;
        yield* harbor.attention.set({ running: "many", waiting: 7 });
        yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[id];
          return line?._tag === "Connected" && line.attention === null;
        });
        yield* harbor.attention.set({ running: 0, waiting: [waiting("01S1", 1000)] });
        yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[id];
          return line?._tag === "Connected" && line.attention?.waiting.length === 1;
        });
        expect(harbor.attention.state).toMatchObject({ asked: 1, live: 1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "saves that the phone is no longer paired with the token it was refused with, and never dials that pairing again",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        const id = harbor.entry.hostId;
        yield* settled(SubscriptionRef.get(counts.lines), (now) => now[id]?._tag === "Connected");
        const [device] = yield* harbor.pico.devices;
        yield* harbor.pico.revoke(device?.id ?? "");
        // The connection that is open stays open: the host refuses the next one.
        yield* harbor.pico.stop;
        yield* harbor.pico.start;
        for (let i = 0; i < 60 && (yield* SubscriptionRef.get(counts.lines))[id]?._tag !== "Refused"; i++) {
          yield* TestClock.adjust("1 second");
          yield* turn;
        }
        expect((yield* SubscriptionRef.get(counts.lines))[id]?._tag).toBe("Refused");
        expect(yield* Ref.get(phoneOf.unpaired)).toStrictEqual([`${id} ${harbor.token}`]);
        const dialed = relay.dialed.size;
        yield* TestClock.adjust("5 minutes");
        yield* turn;
        expect(relay.dialed.size).toBe(dialed);
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual({ _tag: "Refused" });
      }).pipe(Effect.scoped),
  );
});
