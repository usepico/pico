import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import type { Transport } from "@usepico/server/protocol";

// A browser websocket reports no reason when it fails to open, and the window cannot probe the port
// with plain HTTP: pico/server sends no CORS headers. So an unopened socket has no finer reason.
// closed learns when the socket closes, which the RPC client does not report while no call is open.
export const browserTransport = (closed: Deferred.Deferred<string>): Transport => ({
  socket: (url, openTimeout) =>
    Layer.effect(
      Socket.Socket,
      Socket.fromWebSocket(
        Effect.acquireRelease(
          Effect.sync(() => {
            const socket = new WebSocket(url);
            socket.addEventListener("close", (event) =>
              Deferred.doneUnsafe(
                closed,
                Effect.succeed(`the connection closed with code ${event.code}`),
              ),
            );
            return socket;
          }),
          (socket) => Effect.sync(() => socket.close()),
        ),
        { openTimeout, disableReconnects: true },
      ),
    ),
  unopened: (endpoint) =>
    Effect.succeed({
      _tag: "Other",
      port: endpoint.port,
      detail: "the websocket did not open",
    }),
});
