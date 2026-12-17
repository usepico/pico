import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";
import {
  type Client,
  connectWith,
  Disconnected,
  type Endpoint,
  type NotRunning,
  type Transport,
  unopened,
} from "@usepico/server/protocol";

export type OpenSocket = (url: string) => Socket.WebSocketLike;

// How long a websocket that failed to open may take to close after its error event.
const closeWithin = Duration.seconds(1);

const openFailed = (kind: "Timeout" | "Unknown", cause: unknown) =>
  new Socket.SocketError({ reason: new Socket.SocketOpenError({ kind, cause }) });

// React Native's WebSocket on iOS names a refused connection only in the reason of its close
// event, which may come before its error event, after it, or never. The transport waits for the
// open itself, before Socket listens, so each of those orders reaches transport.unopened.
const transport = (openSocket: OpenSocket): Transport => {
  let closeReason = "";
  const opened = (url: string, openTimeout: Duration.Duration) =>
    Effect.gen(function* () {
      const socket = openSocket(url);
      yield* Effect.addFinalizer(() => Effect.sync(() => socket.close()));
      const settled = Deferred.makeUnsafe<boolean>();
      const closed = Deferred.makeUnsafe<string>();
      socket.addEventListener("open", () => Deferred.doneUnsafe(settled, Exit.succeed(true)));
      socket.addEventListener("error", () => Deferred.doneUnsafe(settled, Exit.succeed(false)));
      socket.addEventListener("close", (event) => {
        Deferred.doneUnsafe(closed, Exit.succeed(event.reason ?? ""));
        Deferred.doneUnsafe(settled, Exit.succeed(false));
      });
      const open = yield* Deferred.await(settled).pipe(
        Effect.timeoutOrElse({
          duration: openTimeout,
          orElse: () => Effect.fail(openFailed("Timeout", "the websocket did not open in time")),
        }),
      );
      if (open) return socket;
      closeReason = yield* Deferred.await(closed).pipe(
        Effect.timeoutOrElse({ duration: closeWithin, orElse: () => Effect.succeed("") }),
      );
      return yield* openFailed("Unknown", closeReason);
    });
  return {
    socket: (url, openTimeout) =>
      Layer.effect(
        Socket.Socket,
        Socket.fromWebSocket(opened(url, openTimeout), { openTimeout, disableReconnects: true }),
      ),
    unopened: (endpoint) =>
      /\bConnection refused\b/u.test(closeReason)
        ? Effect.succeed({ _tag: "NothingListens", port: endpoint.port })
        : unopened(endpoint),
  };
};

// The phone has no server.json, so it words on its own the reasons whose text names that file.
const problemOf = (error: { readonly message: string } | NotRunning): string => {
  if (!("reason" in error)) return error.message;
  const { reason } = error;
  if (reason._tag === "NothingListens")
    return `pico/server is not running: nothing listens on port ${reason.port}`;
  if (reason._tag === "TokenRefused")
    return `pico/server is not running: the process on port ${reason.port} refused the token`;
  return error.message;
};

export type Opened =
  | { readonly _tag: "Connected"; readonly client: Client }
  | { readonly _tag: "Unreachable"; readonly problem: string; readonly tokenRefused: boolean };

// pico/server ends its streams and closes the websocket cleanly when it stops, so no call or
// subscription fails; the closed socket is the one sign. lost hears it once the socket had opened.
export const open = (endpoint: Endpoint, lost: (problem: string) => void, openSocket: OpenSocket) =>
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
    return yield* connectWith(transport(openSocket), endpoint).pipe(
      Effect.provideService(RpcClient.ConnectionHooks, hooks),
      Effect.map((client): Opened => ({ _tag: "Connected", client })),
      Effect.catch((error) =>
        Effect.succeed<Opened>({
          _tag: "Unreachable",
          problem: problemOf(error),
          tokenRefused: error._tag === "NotRunning" && error.reason._tag === "TokenRefused",
        }),
      ),
    );
  });
