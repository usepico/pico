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
import { attentionPico } from "@usepico/sessions/testing";
import { type CountsShell, Counts } from "@usepico/ui-mobile/counts";

// Real time, not the test clock: sockets and a restarting pico take it.
const turn = Effect.andThen(
  Effect.promise(() => Bun.sleep(2)),
  TestClock.adjust("10 millis"),
);
const settled = <A>(read: Effect.Effect<A>, check: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 8000; i++) {
      const value = yield* read;
      if (check(value)) return value;
      yield* turn;
    }
    return yield* Effect.die(`never settled: ${String(yield* read)}`);
  });

const clock = { locale: "en-GB", hour12: false, timeZone: "UTC" };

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
    return {
      pico,
      attention,
      entry: { hostId: credential.hostId, pairing },
      token: credential.token,
    };
  });

const waiting = (session: string, since: number, about: string | null = null) => ({
  session,
  since,
  about,
});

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
        const connecting = yield* settled(
          SubscriptionRef.get(counts.lines),
          (now) => now[harbor.entry.hostId] !== undefined,
        );
        expect(connecting[harbor.entry.hostId]).toStrictEqual({ _tag: "Connecting" });

        const seen = yield* settled(
          SubscriptionRef.get(counts.lines),
          (now) => now[harbor.entry.hostId]?._tag === "Connected",
        );
        expect(seen[harbor.entry.hostId]).toStrictEqual({
          _tag: "Connected",
          attention: { running: 0, waiting: [] },
        });

        yield* harbor.attention.set({
          running: 1,
          waiting: [waiting("01S1", 1000, "Publish 2026.1231.1 to npm?")],
        });
        const one = yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[harbor.entry.hostId];
          return line?._tag === "Connected" && line.attention?.waiting.length === 1;
        });
        expect(one[harbor.entry.hostId]).toStrictEqual({
          _tag: "Connected",
          attention: {
            running: 1,
            waiting: [waiting("01S1", 1000, "Publish 2026.1231.1 to npm?")],
          },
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
        expect(kept).toMatchObject({
          _tag: "Connected",
          attention: { waiting: [{ session: "01S1" }] },
        });
        yield* TestClock.adjust("1 second");
        const offline = yield* settled(
          SubscriptionRef.get(counts.lines),
          (now) => now[id]?._tag === "Offline",
        );
        expect(offline[id]).toStrictEqual({ _tag: "Offline", since: stoppedAt });

        // While it is offline, tries that fail change nothing.
        yield* TestClock.adjust("20 seconds");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual({
          _tag: "Offline",
          since: stoppedAt,
        });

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
        yield* settled(
          Effect.sync(() => harbor.attention.state.live),
          (live) => live === 0,
        );
        yield* TestClock.adjust("1 minute");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual(before[id]);

        yield* phoneOf.front(true);
        yield* settled(
          Effect.sync(() => harbor.attention.state.live),
          (live) => live === 1,
        );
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
        yield* settled(
          Effect.sync(() => harbor.attention.state.live),
          (live) => live === 0,
        );
        yield* harbor.pico.stop;
        yield* phoneOf.front(true);
        yield* TestClock.adjust("4 seconds");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]?._tag).toBe("Connected");
        yield* TestClock.adjust("1 second");
        yield* turn;
        expect((yield* SubscriptionRef.get(counts.lines))[id]).toStrictEqual({
          _tag: "Offline",
          since: null,
        });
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
        yield* settled(
          SubscriptionRef.get(counts.lines),
          (now) => now[entry.hostId]?._tag === "Connected",
        );
        expect((yield* SubscriptionRef.get(counts.lines))[entry.hostId]).toStrictEqual({
          _tag: "Connected",
          attention: null,
        });
        const dialed = relay.dialed.size;
        // A minute at a time would end the connection for want of a ping answer, so the clock moves by seconds.
        for (let i = 0; i < 120; i++)
          yield* turn.pipe(Effect.andThen(TestClock.adjust("1 second")));
        expect(relay.dialed.size).toBe(dialed);
        expect((yield* SubscriptionRef.get(counts.lines))[entry.hostId]).toStrictEqual({
          _tag: "Connected",
          attention: null,
        });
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
        for (
          let i = 0;
          i < 60 && (yield* SubscriptionRef.get(counts.lines))[id]?._tag !== "Refused";
          i++
        ) {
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

  it.effect(
    "tries again after 1, 2, 4, 8, 16 and then 30 seconds when a host cannot be reached, and starts over when the phone is online again",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        yield* relay.stop;
        let attempts = 0;
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: Number(new URL(relay.url).port),
              fetch: (request, server) => {
                // The pico dials this relay too, as a server; only the phone's own dials are counted.
                if (request.url.includes("role=client")) attempts += 1;
                return server.upgrade(request) ? undefined : new Response("", { status: 426 });
              },
              websocket: { message: (ws) => ws.close(1012) },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const phoneOf = yield* phone;
        yield* Counts(phoneOf.shell);
        yield* phoneOf.list(harbor.entry);
        // The tick of the test clock, in tenths of a second, at which each attempt reached the relay.
        const stamps: Array<number> = [];
        const ticks = (count: number, tick: { at: number }) =>
          Effect.gen(function* () {
            for (let i = 0; i < count; i++) {
              yield* Effect.promise(() => Bun.sleep(2));
              yield* TestClock.adjust("100 millis");
              tick.at += 1;
              while (stamps.length < attempts) stamps.push(tick.at);
            }
          });
        const tick = { at: 0 };
        yield* settled(
          Effect.sync(() => attempts),
          (n) => n >= 1,
        );
        stamps.push(0);
        yield* ticks(10 * (1 + 2 + 4 + 8 + 16 + 30 + 30) + 30, tick);
        const gaps = stamps.slice(1).map((at, i) => (at - (stamps[i] ?? 0)) / 10);
        // Each gap is the backoff, and a little more for the time the attempt itself took.
        expect(gaps).toHaveLength(7);
        [1, 2, 4, 8, 16, 30, 30].forEach((seconds, i) => {
          expect(gaps[i]).toBeGreaterThanOrEqual(seconds);
          expect(gaps[i]).toBeLessThan(seconds + 0.5);
        });
        const expected = stamps.length;
        yield* PubSub.publish(phoneOf.online, undefined);
        yield* settled(
          Effect.sync(() => attempts),
          (n) => n >= expected + 1,
        );
        // Back at 1 second: the next gap is short again.
        const before = tick.at;
        yield* ticks(25, tick);
        expect(stamps.length).toBeGreaterThan(expected + 1);
        expect((stamps[expected + 1] ?? 0) - before).toBeLessThan(25);
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );

  it.effect(
    "gives each host one connection, ends a removed host's and opens another for a pairing that replaces it only after that one closed, and a host that does not answer delays no other",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const harbor = yield* host(relay);
        const gpu = yield* host(relay);
        const lab = yield* host(relay);
        const phoneOf = yield* phone;
        const counts = yield* Counts(phoneOf.shell);
        yield* lab.pico.stop;
        yield* phoneOf.list(harbor.entry, gpu.entry, lab.entry);
        yield* gpu.attention.set({ running: 0, waiting: [waiting("g1", 5)] });
        yield* settled(SubscriptionRef.get(counts.lines), (now) => {
          const line = now[gpu.entry.hostId];
          return (
            line?._tag === "Connected" &&
            line.attention?.waiting.length === 1 &&
            now[harbor.entry.hostId]?._tag === "Connected"
          );
        });
        expect((yield* SubscriptionRef.get(counts.lines))[lab.entry.hostId]).toStrictEqual({
          _tag: "Connecting",
        });
        expect([harbor, gpu].map(({ attention }) => attention.state.live)).toStrictEqual([1, 1]);

        // Remove gpu-box: its connection ends and its line goes.
        yield* phoneOf.list(harbor.entry, lab.entry);
        yield* settled(
          Effect.sync(() => gpu.attention.state.live),
          (n) => n === 0,
        );
        expect(
          Object.keys(yield* SubscriptionRef.get(counts.lines)).includes(gpu.entry.hostId),
        ).toBe(false);
        // Undo: it counts again, with one connection.
        yield* phoneOf.list(harbor.entry, gpu.entry, lab.entry);
        yield* settled(
          Effect.sync(() => gpu.attention.state.live),
          (n) => n === 1,
        );
        expect(gpu.attention.state.peak).toBe(1);
        expect(harbor.attention.state).toMatchObject({ live: 1, asked: 1, peak: 1 });
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );
});
