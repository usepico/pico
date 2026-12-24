import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import { ControlMessage, serverDial, type ServerRoute } from "@usepico/relay-channel";
import type { Connections } from "./connections.ts";
import { untilSilent } from "./liveness.ts";

const firstRetry = Duration.millis(500);
const longestRetry = Duration.seconds(30);
// A relay that takes the connection and drops it at once is still failing.
const settledAfter = Duration.seconds(30);

const decodeMessage = Schema.decodeEffect(ControlMessage);

const reasonOf = ({ reason }: Socket.SocketError, dialed: string, relay: string): string => {
  if (reason._tag === "SocketCloseError")
    return reason.closeReason
      ? `it closed the connection with code ${reason.code} and ${JSON.stringify(reason.closeReason)}`
      : `it closed the connection with code ${reason.code}`;
  if (reason._tag === "SocketOpenError" && reason.kind === "Timeout")
    return "it did not answer in time";
  const cause = "cause" in reason ? reason.cause : undefined;
  return cause instanceof ErrorEvent ? cause.message.replace(dialed, relay) : reason.message;
};

interface Ended {
  readonly reason: string;
  readonly openFor: Duration.Duration;
}

// Holds the control connection to the relay until it ends, and says why it did.
const session = <R>(
  route: ServerRoute,
  connections: Connections<R>,
): Effect.Effect<Ended, never, R> =>
  Effect.gen(function* () {
    const { url, headers } = serverDial(route);
    let openedAt: number | undefined;
    const held = Effect.gen(function* () {
      const ws = yield* Effect.acquireRelease(
        Effect.sync(() => new WebSocket(url, { headers })),
        (ws) => Effect.sync(() => ws.close(1000)),
      );
      const socket = yield* Socket.fromWebSocket(Effect.succeed(ws), { disableReconnects: true });
      const { pull } = yield* socket.reader;
      openedAt = yield* Clock.currentTimeMillis;
      yield* Effect.logInfo(`pico/relay is connected to ${route.relay}`);
      // workerd reports the relay's close 10 to 20 seconds late on a websocket that never sent a frame.
      ws.send("open");
      const read = Effect.gen(function* () {
        for (const frame of yield* pull) {
          const message = yield* decodeMessage(String(frame));
          const ids = message.type === "sync" ? message.connectionIds : [message.connectionId];
          yield* Effect.forEach(
            ids,
            message.type === "disconnected" ? connections.close : connections.open,
            { discard: true },
          );
        }
      });
      return yield* Effect.raceFirst(
        Effect.forever(read),
        Effect.as(untilSilent(ws), "it stopped answering"),
      );
    });
    const reason = yield* held.pipe(
      Effect.scoped,
      Effect.catchTags({
        SocketError: (error) => Effect.succeed(reasonOf(error, url, route.relay)),
        SchemaError: () => Effect.succeed("it sent a message pico does not know"),
      }),
    );
    const now = yield* Clock.currentTimeMillis;
    return { reason, openFor: Duration.millis(openedAt === undefined ? 0 : now - openedAt) };
  });

export const holdControl = <R>(route: ServerRoute, connections: Connections<R>) =>
  Effect.gen(function* () {
    let retry = firstRetry;
    let warned = false;
    while (true) {
      const { reason, openFor } = yield* session(route, connections);
      if (Duration.isGreaterThanOrEqualTo(openFor, settledAfter)) {
        retry = firstRetry;
        warned = false;
      }
      if (!warned)
        yield* Effect.logWarning(
          `pico/relay has no connection to ${route.relay} and keeps trying: ${reason}`,
        );
      warned = true;
      yield* Effect.sleep(retry);
      retry = Duration.min(Duration.times(retry, 2), longestRetry);
    }
  });
