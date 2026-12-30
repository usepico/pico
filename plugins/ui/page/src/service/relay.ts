import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import {
  type AuthFrame,
  type AuthRejected,
  connect,
  type HandshakeFailed,
  type HandshakeTimeout,
  type HostId,
  hostIdOf,
  type WebSocketNotOpened,
} from "@usepico/device-channel";
import type { Route } from "@usepico/devices/api";
import { clientUrl } from "@usepico/relay-channel";
import { connectOver, type Disconnected } from "@usepico/server/protocol";
import type { Target } from "./connection.ts";

// A pico, as a pairing link names it. The first route is the one that is dialed.
export interface HostRoute {
  readonly hostKey: Uint8Array;
  readonly routes: readonly [Route, ...Array<Route>];
}

// What pico knows a paired device by, and the name it gave itself.
export interface Credential {
  readonly hostId: HostId;
  readonly deviceId: string;
  readonly token: string;
  readonly hostName: string;
}

export type RelayFailure = "unreachable" | "noAnswer" | "dropped" | "expired" | "refused";

const failureOf = (
  error: WebSocketNotOpened | HandshakeTimeout | HandshakeFailed | AuthRejected | Disconnected,
): RelayFailure => {
  switch (error._tag) {
    case "WebSocketNotOpened":
      return "unreachable";
    case "HandshakeTimeout":
      return "noAnswer";
    case "HandshakeFailed":
    case "Disconnected":
      return "dropped";
    case "AuthRejected":
      return error.reason === "expired" ? "expired" : "refused";
  }
};

const dial = ({ hostKey, routes: [{ relay, serverId }] }: HostRoute, auth: AuthFrame) =>
  Effect.suspend(() => connect({ url: clientUrl(relay, serverId), hostKey, auth })).pipe(
    Effect.provide(Socket.layerWebSocketConstructorGlobal),
  );

// Pairs this device with the secret of a pairing link. The connection it pairs over is closed again.
export const pairThrough = (
  route: HostRoute,
  { secret, deviceName }: { readonly secret: string; readonly deviceName: string },
): Effect.Effect<Credential, RelayFailure> =>
  dial(route, { _tag: "Pair", secret, deviceName }).pipe(
    Effect.mapError(failureOf),
    Effect.flatMap(({ reply }) =>
      reply._tag === "Paired"
        ? Effect.succeed({
            hostId: hostIdOf(route.hostKey),
            deviceId: reply.deviceId,
            token: reply.token,
            hostName: reply.hostName,
          })
        : Effect.fail("dropped" as const),
    ),
    Effect.scoped,
  );

const messageOf = (failure: RelayFailure, relay: string) => {
  switch (failure) {
    case "unreachable":
      return `cannot reach the relay at ${relay}: check this device's internet connection`;
    case "noAnswer":
      return `pico did not answer through the relay at ${relay}: check that pico is running on your computer`;
    case "dropped":
      return `the connection through the relay at ${relay} ended before pico answered`;
    case "expired":
    case "refused":
      return "pico no longer accepts this device";
  }
};

export interface RelayProblem {
  readonly failure: RelayFailure;
  readonly message: string;
}

// The pico at route for a device paired with it.
export const relayed = (
  route: HostRoute,
  { deviceId, token }: Pick<Credential, "deviceId" | "token">,
): Omit<Target, "open"> & {
  readonly open: Effect.Effect<Effect.Success<Target["open"]>, RelayProblem, Scope.Scope>;
} => ({
  id: `${hostIdOf(route.hostKey)} ${deviceId}`,
  open: Effect.gen(function* () {
    const closed = yield* Deferred.make<string>();
    const client = yield* dial(route, { _tag: "Resume", deviceId, token }).pipe(
      Effect.flatMap(({ socket }) => connectOver(socket)),
      Effect.provideService(RpcClient.ConnectionHooks, {
        onConnect: Effect.void,
        onDisconnect: Deferred.succeed(closed, "the connection through the relay ended"),
      }),
    );
    return { client, closed: Deferred.await(closed) };
  }).pipe(
    Effect.mapError((error) => {
      const failure = failureOf(error);
      return { failure, message: messageOf(failure, new URL(route.routes[0].relay).host) };
    }),
  ),
});
