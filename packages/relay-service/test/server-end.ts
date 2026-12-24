import * as Effect from "effect/Effect";
import {
  accept,
  type ConnectionId,
  generateNoiseKeyPair,
  serverDial,
  serverIdOf,
} from "@usepico/relay-channel";
import { dialRaw } from "./raw-socket.ts";

export const newRoute = (relay: string) => ({
  relay,
  routeSecret: crypto.getRandomValues(new Uint8Array(32)),
});

// A server end as a daemon runs one: its control connection names each client that dials in, and it
// accepts each of them on a data connection of its own.
export const startServerEnd = Effect.fnUntraced(function* (relay: string) {
  const route = newRoute(relay);
  const keyPair = generateNoiseKeyPair();
  const control = yield* dialRaw(serverDial(route));
  yield* control.control;
  const acceptNext: Effect.Effect<ConnectionId, unknown> = Effect.flatMap(
    control.control,
    (message) => (message.type === "connected" ? Effect.succeed(message.connectionId) : acceptNext),
  );
  return {
    control,
    route,
    serverId: serverIdOf(route.routeSecret),
    serverKey: keyPair.publicKey,
    accept: Effect.flatMap(acceptNext, (connectionId) =>
      accept({ ...route, keyPair, connectionId }),
    ),
  };
});

export type ServerEnd = Effect.Success<ReturnType<typeof startServerEnd>>;
