import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as PubSub from "effect/PubSub";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { connectOver, Disconnected, type Endpoint } from "@usepico/server/protocol";
import { silentDouble, withProbe } from "../test/server.ts";

const openTo = ({ port, token }: Endpoint) =>
  Effect.acquireRelease(
    Effect.callback<WebSocket>((resume) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
      ws.onopen = () => resume(Effect.succeed(ws));
      ws.onerror = () => resume(Effect.die("the websocket did not open"));
    }),
    (ws) => Effect.sync(() => ws.terminate()),
  ).pipe(
    Effect.flatMap((ws) => Socket.fromWebSocket(Effect.succeed(ws), { disableReconnects: true })),
  );

// A websocket to pico/server whose frames wait while it is held, as they do behind a large answer.
const holdable = (endpoint: Endpoint) =>
  Effect.gen(function* () {
    const { reader, writer } = yield* openTo(endpoint);
    const flowing = yield* Latch.make(true);
    return {
      hold: flowing.close,
      release: flowing.open,
      socket: Socket.make({
        reader: Effect.map(reader, ({ pull, upgrade }) => ({
          pull: Effect.tap(pull, () => flowing.await),
          upgrade,
        })),
        writer,
      }),
    };
  });

// The pinger acts every 5 seconds.
const elapse = (duration: Duration.Input) =>
  Effect.repeat(TestClock.adjust("5 seconds"), {
    times: Duration.toSeconds(duration) / 5 - 1,
  });

describe("a client over a websocket its caller opened", () => {
  it.effect("gets an item larger than 16 MiB whole", () =>
    Effect.gen(function* () {
      const { endpoint, state } = yield* withProbe;
      yield* Deferred.succeed(state.gate, undefined);
      const client = yield* connectOver(yield* openTo(endpoint));
      const items = yield* client.subscribe("test/probe/feed", { name: "large" });
      const text = "x".repeat(17 * 1024 * 1024);
      yield* PubSub.publish(state.published, text);
      const [item] = yield* Stream.runCollect(Stream.take(items, 1));
      expect(item === `large: ${text}`).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("gets an answer that arrives after 40 seconds of silence", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* withProbe;
      const { socket, hold, release } = yield* holdable(endpoint);
      const client = yield* connectOver(socket);
      yield* hold;
      const calling = yield* Effect.forkChild(client.call("test/probe/echo", { text: "slow" }));
      yield* elapse("40 seconds");
      yield* release;
      expect(yield* Fiber.join(calling)).toStrictEqual({
        _tag: "Success",
        output: { text: "slow" },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ends its calls with Disconnected once the websocket has been silent for 45 seconds",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const { socket, hold } = yield* holdable(endpoint);
        const client = yield* connectOver(socket);
        yield* hold;
        const calling = yield* Effect.forkChild(client.call("test/probe/echo", { text: "lost" }));
        yield* elapse("45 seconds");
        expect(yield* Effect.flip(Fiber.join(calling))).toBeInstanceOf(Disconnected);
        const later = client.call("test/probe/echo", { text: "later" });
        expect(yield* Effect.flip(later)).toBeInstanceOf(Disconnected);
      }).pipe(Effect.scoped),
  );

  it.effect("fails with Disconnected when the server does not answer within 10 seconds", () =>
    Effect.gen(function* () {
      const socket = yield* openTo(yield* silentDouble);
      const connecting = yield* Effect.forkChild(Effect.flip(connectOver(socket)));
      yield* elapse("10 seconds");
      const error = yield* Fiber.join(connecting);
      expect(error).toBeInstanceOf(Disconnected);
      expect(error.message).toBe(
        "lost the connection to pico/server: it did not answer within 10s",
      );
    }).pipe(Effect.scoped),
  );
});
