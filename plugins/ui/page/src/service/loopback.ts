import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";
import { connectWith, type Endpoint, type Transport } from "@usepico/server/protocol";
import type { Target } from "./connection.ts";

// A browser websocket reports no reason when it fails to open, and the window cannot probe the port
// with plain HTTP: pico/server sends no CORS headers. So an unopened socket has no finer reason.
// closed learns when the connection ends, which the RPC client does not report while no call is
// open: from the socket's close event with its code, or else from the RPC client's disconnect hook,
// which also runs when pings go unanswered while the socket stays open. abandon closes the socket,
// which ends an open that would otherwise wait out its timeout even when interrupted.
const browserTransport = (closed: Deferred.Deferred<string>) => {
  let opened: WebSocket | undefined;
  const transport: Transport = {
    socket: (url, openTimeout) =>
      Layer.merge(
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
                opened = socket;
                return socket;
              }),
              (socket) => Effect.sync(() => socket.close()),
            ),
            { openTimeout, disableReconnects: true },
          ),
        ),
        Layer.succeed(RpcClient.ConnectionHooks, {
          onConnect: Effect.void,
          onDisconnect: Deferred.succeed(closed, "it stopped answering"),
        }),
      ),
    unopened: (endpoint) =>
      Effect.succeed({
        _tag: "Other",
        port: endpoint.port,
        detail: "the websocket did not open",
      }),
  };
  return { transport, abandon: Effect.sync(() => opened?.close()) };
};

// The pico/server at endpoint on this machine's loopback, over a browser websocket.
export const loopback = (endpoint: Endpoint): Target => ({
  id: `${endpoint.port} ${endpoint.token}`,
  port: endpoint.port,
  open: Effect.gen(function* () {
    const closed = yield* Deferred.make<string>();
    const { transport, abandon } = browserTransport(closed);
    const opening = yield* Effect.forkScoped(connectWith(transport, endpoint));
    const client = yield* Effect.onInterrupt(Fiber.join(opening), () => abandon);
    return { client, closed: Deferred.await(closed) };
  }),
});
