import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";
import {
  type Client,
  connectWith,
  Disconnected,
  type Endpoint,
  type NotRunningReason,
  type Transport,
  unopened,
} from "@usepico/server/protocol";

// React Native's WebSocket on iOS names a refused connection only in the reason of its close
// event. Any other failure, such as a refused token, pico/server's plain HTTP request explains.
export const unopenedAfter =
  (closeReason: string) =>
  (endpoint: Endpoint): Effect.Effect<NotRunningReason> =>
    /\bConnection refused\b/u.test(closeReason)
      ? Effect.succeed({ _tag: "NothingListens", port: endpoint.port })
      : unopened(endpoint);

// The error event that fails the open comes before the close event that carries the reason.
const transport = (): Transport => {
  const closed = Deferred.makeUnsafe<string>();
  return {
    socket: (url, openTimeout) =>
      Layer.effect(
        Socket.Socket,
        Socket.fromWebSocket(
          Effect.acquireRelease(
            Effect.sync(() => {
              const socket = new WebSocket(url);
              socket.addEventListener("close", (event) => {
                Deferred.doneUnsafe(closed, Effect.succeed(event.reason));
              });
              return socket;
            }),
            (socket) => Effect.sync(() => socket.close()),
          ),
          { openTimeout, disableReconnects: true },
        ),
      ),
    unopened: (endpoint) =>
      Effect.flatMap(Deferred.await(closed), (reason) => unopenedAfter(reason)(endpoint)),
  };
};

export type Opened =
  | { readonly _tag: "Connected"; readonly client: Client }
  | { readonly _tag: "Unreachable"; readonly problem: string };

// pico/server ends its streams and closes the websocket cleanly when it stops, so no call or
// subscription fails; the closed socket is the one sign. lost hears it once the socket had opened.
export const open = (endpoint: Endpoint, lost: (problem: string) => void) =>
  Effect.gen(function* () {
    let opened = false;
    const hooks = {
      onConnect: Effect.sync(() => {
        opened = true;
      }),
      onDisconnect: Effect.sync(() => {
        if (opened) lost(new Disconnected({ detail: "its websocket closed" }).message);
      }),
    };
    return yield* connectWith(transport(), endpoint).pipe(
      Effect.provideService(RpcClient.ConnectionHooks, hooks),
      Effect.map((client): Opened => ({ _tag: "Connected", client })),
      Effect.catch((error) =>
        Effect.succeed<Opened>({ _tag: "Unreachable", problem: error.message }),
      ),
    );
  });
