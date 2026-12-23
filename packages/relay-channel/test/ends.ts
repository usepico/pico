import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Socket from "effect/socket/Socket";
import {
  accept,
  type AuthFrame,
  connect,
  ConnectionId,
  generateNoiseKeyPair,
  serverIdOf,
} from "../src/index.ts";
import type { pipeRelay } from "./pipe-relay.ts";

export type Relay = ReturnType<typeof pipeRelay>;

export const keyPair = generateNoiseKeyPair();
export const route = { relay: "ws://relay.test", routeSecret: new Uint8Array(32).fill(7) };
export const resume: AuthFrame = { _tag: "Resume", deviceId: "phone", token: "the-credential" };

export const through =
  (relay: Relay) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Socket.WebSocketConstructor, relay.construct);

export const client = (options: { readonly auth?: AuthFrame; readonly key?: Uint8Array } = {}) =>
  connect({
    relay: route.relay,
    serverId: serverIdOf(route.routeSecret),
    serverKey: options.key ?? keyPair.publicKey,
    auth: options.auth ?? resume,
  });

export const server = accept({ ...route, keyPair, connectionId: ConnectionId.make("phone") });

export const io = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const { pull } = yield* socket.reader;
  const { write } = yield* socket.writer;
  return { pull, write };
});

// Both ends of an admitted channel, each reading and writing.
export const joined = Effect.gen(function* () {
  const [{ socket, reply }, admitted] = yield* Effect.all(
    [client(), Effect.flatMap(server, ({ admit }) => admit({ _tag: "Accepted" }))],
    { concurrency: 2 },
  );
  assert.deepStrictEqual(reply, { _tag: "Accepted" });
  return { client: yield* io(socket), server: yield* io(admitted) };
});

export const flipByte = (data: string | Uint8Array): Uint8Array => {
  assert(typeof data !== "string");
  const flipped = data.slice();
  const at = flipped.length >> 1;
  flipped[at] = (flipped[at] ?? 0) ^ 1;
  return flipped;
};
