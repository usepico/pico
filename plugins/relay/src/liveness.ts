import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

// Three missed pings are noticed within 8 seconds, so a phone that dials as the relay goes silent still
// gets through within the 15 seconds it gives its handshake.
const interval = Duration.seconds(2);
const missedPings = 3;

// Pings the other end of the websocket, and returns once it has stopped answering.
export const untilSilent = (ws: WebSocket) =>
  Effect.gen(function* () {
    let heard = false;
    const hear = () => {
      heard = true;
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        ws.addEventListener("message", hear);
        ws.addEventListener("pong", hear);
      }),
      () =>
        Effect.sync(() => {
          ws.removeEventListener("message", hear);
          ws.removeEventListener("pong", hear);
        }),
    );
    let missed = 0;
    while (missed < missedPings) {
      ws.ping();
      yield* Effect.sleep(interval);
      missed = heard ? 0 : missed + 1;
      heard = false;
    }
    ws.terminate();
  }).pipe(Effect.scoped);
