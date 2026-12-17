import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import { type Client, connectWith, Disconnected, type Transport } from "@usepico/server/protocol";
import type { Attempt, Attempted } from "@usepico/renderer";
import { type Bridge, Connection, UnopenedReason } from "../bridge.ts";
import { rendererClient } from "./client.ts";

// The window opens pico/server's websocket itself. It cannot read why one did not open, so it asks
// the main process, which can make a plain HTTP request to the port.
const transport = (bridge: Bridge): Transport => ({
  socket: (url, openTimeout) =>
    Layer.effect(
      Socket.Socket,
      Socket.fromWebSocket(
        Effect.acquireRelease(
          Effect.sync(() => new WebSocket(url)),
          (socket) => Effect.sync(() => socket.close()),
        ),
        { openTimeout, disableReconnects: true },
      ),
    ),
  unopened: (endpoint) =>
    Effect.promise(() => bridge.unopened(endpoint)).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(UnopenedReason)),
      Effect.orDie,
    ),
});

export type Opened =
  | { readonly _tag: "Connected"; readonly client: Client }
  | { readonly _tag: "Unreachable"; readonly problem: string };

// pico/server ends its streams and closes the websocket cleanly when it stops, so no call or
// subscription fails; the closed socket is the one sign. lost hears it once the socket had opened.
export const open = (bridge: Bridge, lost: (problem: string) => void) =>
  Effect.gen(function* () {
    const connection = yield* Effect.promise(() => bridge.connection()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Connection)),
      Effect.orDie,
    );
    if (connection._tag === "Unreachable") return connection;
    let opened = false;
    const hooks = {
      onConnect: Effect.sync(() => {
        opened = true;
      }),
      onDisconnect: Effect.sync(() => {
        if (opened) lost(new Disconnected({ detail: "its websocket closed" }).message);
      }),
    };
    return yield* connectWith(transport(bridge), connection.endpoint).pipe(
      Effect.provideService(RpcClient.ConnectionHooks, hooks),
      Effect.map((client): Opened => ({ _tag: "Connected", client })),
      Effect.catch((error) =>
        Effect.succeed<Opened>({ _tag: "Unreachable", problem: error.message }),
      ),
    );
  });

const unreachable = (failure: string): Attempted<string> => ({ _tag: "Unreachable", failure });

// One attempt to connect to the endpoint in server.json as it is now, so a pico/server that came
// back on another port is found. A failure is the problem as the window shows it.
export const attempt = (bridge: Bridge): Attempt<string> =>
  Effect.gen(function* () {
    const lost = yield* Deferred.make<string>();
    const hear = (problem: string) => void Deferred.doneUnsafe(lost, Exit.succeed(problem));
    const opened = yield* open(bridge, hear);
    if (opened._tag === "Unreachable") return unreachable(opened.problem);
    const attempted: Attempted<string> = {
      _tag: "Connected",
      roots: opened.client.roots,
      client: rendererClient(opened.client, hear),
      lost: Deferred.await(lost),
    };
    return attempted;
  }).pipe(Effect.catchCause((cause) => Effect.succeed(unreachable(Cause.pretty(cause)))));
