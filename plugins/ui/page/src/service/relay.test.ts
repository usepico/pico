import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Socket from "effect/socket/Socket";
import { budgeted, pairThrough, relayed } from "@usepico/ui-page/front-end";
import { localRelay, picoBehind } from "@usepico/ui-page/testing/relay";

const phone = { deviceName: "test phone" };

type Offer = Effect.Success<Effect.Success<ReturnType<typeof picoBehind>>["offer"]>;

const pairWith = ({ secret, ...route }: Offer) =>
  Effect.map(pairThrough(route, { secret, ...phone }), (credential) => relayed(route, credential));

// One turn of the event loop, in which sockets deliver what has arrived.
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

const settled = (check: () => boolean) => Effect.repeat(turn, { until: check, times: 10_000 });

// What pico says of a link once it is connected to the relay again, which a jump of the clock cuts off.
const answered = (failing: Effect.Effect<string, unknown>) =>
  Effect.raceFirst(
    failing.pipe(
      Effect.repeat({ until: (failure) => failure === "expired" || failure === "refused" }),
    ),
    Effect.andThen(TestClock.adjust("1 second"), Effect.repeat(turn, { times: 20 })).pipe(
      Effect.forever,
    ),
  );

// Ends the wait for a pico that is not there, once the device has said hello to the relay.
const unanswered = <A, E, R>(
  relay: { readonly dialed: ReadonlySet<string> },
  dial: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { size } = relay.dialed;
    const dialing = yield* Effect.forkScoped(Effect.flip(dial));
    yield* settled(() => relay.dialed.size > size);
    yield* TestClock.adjust("15 seconds");
    return yield* Fiber.join(dialing);
  });

describe("a pico behind a relay", () => {
  it.effect(
    "takes a device that pairs with a link, answers it, tells it when the connection ends, and takes it again after a restart",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const target = yield* pairWith(yield* pico.offer);
        const listed = Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* target.open;
            return yield* client.call("pico/devices/devices", {});
          }),
        );
        expect(yield* listed).toMatchObject({ output: [{ name: "test phone" }] });

        const { closed } = yield* target.open;
        yield* pico.stop;
        expect(yield* closed).toBe("the connection through the relay ended");

        yield* pico.start;
        expect(yield* listed).toMatchObject({ output: [{ name: "test phone" }] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses to pair with a link that was used or replaced, and one that has expired, and pairs with the next one",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const used = yield* pico.offer;
        yield* pairWith(used);
        expect(yield* Effect.flip(pairWith(used))).toBe("refused");
        const replaced = yield* pico.offer;
        const expired = yield* pico.offer;
        expect(yield* Effect.flip(pairWith(replaced))).toBe("refused");
        yield* TestClock.adjust("10 minutes");
        expect(yield* answered(Effect.flip(pairWith(expired)))).toBe("expired");
        yield* pairWith(yield* pico.offer);
        expect(yield* pico.devices).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("dials under a new connection id each time one pairing effect runs", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const { secret, ...route } = yield* pico.offer;
      const pairing = pairThrough(route, { secret, ...phone });
      yield* pairing;
      expect(yield* Effect.flip(pairing)).toBe("refused");
      expect(relay.dialed.size).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is told apart from a relay that is gone and one that hangs up, both when a device pairs and when it comes back",
    () =>
      Effect.gen(function* () {
        const relay = yield* localRelay;
        const pico = yield* picoBehind(relay.url);
        const target = yield* pairWith(yield* pico.offer);
        const offer = yield* pico.offer;
        const { host } = new URL(relay.url);

        yield* pico.stop;
        expect(yield* unanswered(relay, pairWith(offer))).toBe("noAnswer");
        expect(yield* unanswered(relay, target.open)).toStrictEqual({
          failure: "noAnswer",
          message: `pico did not answer through the relay at ${host}: check that pico is running on your computer`,
        });

        yield* relay.stop;
        expect(yield* Effect.flip(pairWith(offer))).toBe("unreachable");
        expect(yield* Effect.flip(target.open)).toStrictEqual({
          failure: "unreachable",
          message: `cannot reach the relay at ${host}: check this device's internet connection`,
        });

        const rude = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: Number(new URL(relay.url).port),
              fetch: (request, server) =>
                server.upgrade(request) ? undefined : new Response("", { status: 426 }),
              websocket: { message: (ws) => ws.close(1012) },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        expect(rude.port).toBe(Number(new URL(relay.url).port));
        expect(yield* Effect.flip(pairWith(offer))).toBe("dropped");
        expect(yield* Effect.flip(target.open)).toStrictEqual({
          failure: "dropped",
          message: `the connection through the relay at ${host} ended before pico answered`,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a device it has unpaired, and ends the connection it had", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const target = yield* pairWith(yield* pico.offer);
      const { closed } = yield* target.open;
      const [device] = yield* pico.devices;
      yield* pico.revoke(device?.id ?? "");
      yield* closed;
      expect(yield* Effect.flip(target.open)).toMatchObject({ failure: "refused" });
    }).pipe(Effect.scoped),
  );

  it.effect("ends a dial that a relay leaves unanswered as soon as it is interrupted", () =>
    Effect.gen(function* () {
      const dialed = Promise.withResolvers<void>();
      const silent = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: { data: () => dialed.resolve() },
          }),
        ),
        (listener) => Effect.sync(() => listener.stop(true)),
      );
      const relay = yield* localRelay;
      const { secret: _secret, ...route } = yield* (yield* picoBehind(relay.url)).offer;
      const target = relayed(
        {
          ...route,
          routes: [{ ...route.routes[0], relay: `ws://127.0.0.1:${silent.port}` }],
        },
        { deviceId: "device", token: "token" },
      );
      const dialing = yield* Effect.forkChild(Effect.scoped(target.open));
      yield* Effect.promise(() => dialed.promise);
      yield* Fiber.interrupt(dialing);
    }).pipe(Effect.scoped),
  );
});

describe("the budget of a connection", () => {
  // A socket whose host sends these chunks, one for each read, and then nothing.
  const sending = (...chunks: ReadonlyArray<string | Uint8Array>) => {
    const left = [...chunks];
    return Socket.make({
      writer: Effect.succeed({ write: () => Effect.void, writeAll: () => Effect.void }),
      reader: Effect.succeed({
        pull: Effect.suspend(() => {
          const next = left.shift();
          return next === undefined ? Effect.never : Effect.succeed([next] as const);
        }),
        upgrade: Socket.SocketUpgradeError.unsupported,
      }),
    });
  };
  const reads = (socket: Socket.Socket, count: number) =>
    Effect.gen(function* () {
      const { pull } = yield* socket.reader;
      const got: Array<number> = [];
      for (let i = 0; i < count; i++) {
        const [chunk] = yield* pull;
        got.push(typeof chunk === "string" ? chunk.length : (chunk?.byteLength ?? 0));
      }
      return got;
    });
  const limit = { bytes: 100, within: Duration.seconds(10) };

  it.effect("cuts off a pico that sends more than the budget of a relayed connection", () =>
    Effect.gen(function* () {
      const relay = yield* localRelay;
      const pico = yield* picoBehind(relay.url);
      const { secret, ...route } = yield* pico.offer;
      const credential = yield* pairThrough(route, { secret, ...phone });
      const opened = relayed(route, credential, { bytes: 1_000_000, within: Duration.seconds(10) });
      const listed = Effect.scoped(
        Effect.gen(function* () {
          const { client } = yield* opened.open;
          return yield* client.call("pico/devices/devices", {});
        }),
      );
      expect(yield* listed).toMatchObject({ output: [{ name: "test phone" }] });
      const tiny = relayed(route, credential, { bytes: 1, within: Duration.seconds(10) });
      expect(yield* Effect.flip(tiny.open)).toMatchObject({ failure: "dropped" });
    }).pipe(Effect.scoped),
  );

  it.effect("passes what a host sends within its budget, strings and bytes alike", () =>
    Effect.gen(function* () {
      const socket = budgeted(sending("x".repeat(60), new Uint8Array(40)), limit);
      expect(yield* reads(socket, 2)).toStrictEqual([60, 40]);
    }).pipe(Effect.scoped),
  );

  it.effect("counts a text frame by its bytes, not its characters", () =>
    Effect.gen(function* () {
      const socket = budgeted(sending("é".repeat(30), "é".repeat(21)), limit);
      const failure = yield* Effect.flip(reads(socket, 2));
      expect(failure.reason._tag).toBe("SocketReadError");
    }).pipe(Effect.scoped),
  );

  it.effect("ends the connection with a read error at the first byte over the budget", () =>
    Effect.gen(function* () {
      const socket = budgeted(sending(new Uint8Array(60), "x".repeat(41)), limit);
      const failure = yield* Effect.flip(reads(socket, 2));
      expect(failure).toBeInstanceOf(Socket.SocketError);
      expect(failure.reason._tag).toBe("SocketReadError");
    }).pipe(Effect.scoped),
  );

  it.effect("starts a new window once the budget's time has passed", () =>
    Effect.gen(function* () {
      const socket = budgeted(sending("x".repeat(60), "x".repeat(60), "x".repeat(60)), limit);
      const { pull } = yield* socket.reader;
      yield* pull;
      yield* TestClock.adjust("10 seconds");
      yield* pull;
      yield* TestClock.adjust("9 seconds");
      const failure = yield* Effect.flip(pull);
      expect(failure.reason._tag).toBe("SocketReadError");
    }).pipe(Effect.scoped),
  );
});
