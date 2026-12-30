import { assert, layer } from "@effect/vitest";
import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import {
  type AuthFrame,
  connect,
  generateNoiseKeyPair,
  maxRecordBytes,
} from "@usepico/device-channel";
import {
  clientUrl,
  ConnectionId,
  maxMessageBytes,
  relayUrl,
  serverDial,
  ServerId,
  serverIdOf,
} from "@usepico/relay-channel";
import { dialByHand } from "./by-hand.ts";
import { dialRaw } from "./raw-socket.ts";
import { newRoute, type ServerEnd, startServerEnd } from "./server-end.ts";
import { holds, wireTap } from "./wire.ts";

class Relay extends Context.Service<Relay, { readonly url: string }>()(
  "@usepico/relay-service/test/Relay",
) {}

// workerd can drop a connection 10 seconds after its websocket's close frames, and Bun reports the
// close only then.
const patience = 60_000;

const auth: AuthFrame = { _tag: "Resume", deviceId: "phone-1", token: "the-phones-credential" };

const io = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const { pull } = yield* socket.reader;
  const { write } = yield* socket.writer;
  return { pull, write };
});

const dialIn = (relay: string, { serverId, serverKey }: ServerEnd) =>
  connect({ url: clientUrl(relay, serverId), hostKey: serverKey, auth });

const join = Effect.fnUntraced(function* (relay: string, server: ServerEnd) {
  const [{ socket }, admitted] = yield* Effect.all(
    [
      dialIn(relay, server),
      Effect.flatMap(server.accept, (accepted) => {
        assert.deepStrictEqual(accepted.auth, auth);
        return accepted.admit({ _tag: "Accepted" });
      }),
    ],
    { concurrency: 2 },
  );
  return { client: yield* io(socket), server: yield* io(admitted) };
});

const closeCode = (pull: Effect.Effect<unknown, Socket.SocketError>) =>
  Effect.map(Effect.flip(pull), ({ reason }) =>
    reason._tag === "SocketCloseError" ? reason.code : reason._tag,
  );

const clientDial = (relay: string, serverId: ServerId) => ({
  url: relayUrl(relay, serverId, { role: "client", connectionId: ConnectionId.make("raw") }),
});

// What a relay owes the two ends, whichever runtime it runs in.
export const relayContract = (
  name: string,
  serve: Effect.Effect<{ readonly url: string }, never, Scope.Scope>,
) =>
  layer(Layer.merge(Layer.effect(Relay, serve), BunSocket.layerWebSocketConstructor), {
    timeout: "2 minutes",
  })(name, (it) => {
    it.effect(
      "carries text and 1 MiB both ways unchanged, and sees neither them nor the token",
      () => {
        const wire = wireTap();
        return Effect.gen(function* () {
          const { url } = yield* Relay;
          const ends = yield* join(url, yield* startServerEnd(url));
          const megabyte = new Uint8Array(1024 * 1024);
          for (let at = 0; at < megabyte.length; at += 65_536)
            crypto.getRandomValues(megabyte.subarray(at, at + 65_536));
          for (const [from, to] of [
            [ends.client, ends.server],
            [ends.server, ends.client],
          ] as const)
            for (const message of ["hello", megabyte]) {
              yield* from.write(message);
              const [received] = yield* to.pull;
              assert(Buffer.from(received).equals(Buffer.from(message)));
              assert.strictEqual(typeof received, typeof message);
            }

          for (const frames of [wire.sent, wire.received]) {
            assert.isAbove(frames.length, 6);
            assert.isFalse(holds(frames, "hello"));
            assert.isFalse(holds(frames, auth.token));
          }
        }).pipe(Effect.provide(wire.layer));
      },
    );

    it.effect(
      "a client with another server key fails, and the server end sees no auth frame",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const server = yield* startServerEnd(url);
          const wrong = { ...server, serverKey: generateNoiseKeyPair().publicKey };
          const [connected, accepted] = yield* Effect.all(
            [Effect.flip(dialIn(url, wrong)), Effect.flip(server.accept)],
            { concurrency: 2 },
          );
          assert.strictEqual(connected._tag, "HandshakeFailed");
          assert.propertyVal(accepted, "_tag", "HandshakeFailed");
        }),
      patience,
    );

    it.effect(
      "a rejected client learns the server end's reason",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const server = yield* startServerEnd(url);
          const [error] = yield* Effect.all(
            [
              Effect.flip(dialIn(url, server)),
              Effect.flatMap(server.accept, ({ reject }) => reject("revoked")),
            ],
            { concurrency: 2 },
          );
          assert(error._tag === "AuthRejected");
          assert.strictEqual(error.reason, "revoked");
        }),
      patience,
    );

    it.effect(
      "a client of a server that is not there times out after 15 seconds",
      () => {
        const wire = wireTap();
        return Effect.gen(function* () {
          const { url } = yield* Relay;
          const serverId = serverIdOf(newRoute(url).routeSecret);
          const connecting = yield* connect({
            url: clientUrl(url, serverId),
            hostKey: generateNoiseKeyPair().publicKey,
            auth,
          }).pipe(Effect.flip, Effect.forkScoped({ startImmediately: true }));
          yield* wire.firstSent;
          yield* TestClock.adjust(Duration.seconds(15));
          assert.strictEqual((yield* Fiber.join(connecting))._tag, "HandshakeTimeout");
        }).pipe(Effect.provide(wire.layer));
      },
      patience,
    );

    it.effect(
      "closes with 1009 a client that sends too much before the server end arrives",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          for (const frames of [
            Array.from({ length: 201 }, () => "x"),
            [new Uint8Array(64 * 1024 + 1)],
          ]) {
            const client = yield* dialRaw(clientDial(url, serverIdOf(newRoute(url).routeSecret)));
            yield* Effect.forEach(frames, client.send);
            assert.strictEqual(yield* client.closed, 1009);
          }
        }),
      patience,
    );

    it.effect(
      "keeps 200 messages or 64 KiB for a server end that comes later, in order",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          for (const frames of [
            Array.from({ length: 200 }, (_, index) => `message ${index}`),
            [new Uint8Array(64 * 1024 - 1).fill(1), new Uint8Array([2])],
          ]) {
            const route = newRoute(url);
            const client = yield* dialRaw(clientDial(url, serverIdOf(route.routeSecret)));
            yield* Effect.forEach(frames, client.send);
            const received = Effect.gen(function* () {
              yield* client.ping;
              const data = yield* dialRaw(serverDial(route, ConnectionId.make("raw")));
              yield* client.send("after the server end came");
              return yield* Effect.replicateEffect(data.next, frames.length + 1);
            });
            assert.deepStrictEqual(yield* Effect.raceFirst(received, client.closed), [
              ...frames,
              "after the server end came",
            ]);
          }
        }),
      patience,
    );

    it.effect(
      "forwards a message of 32 MiB, and closes with 1009 on a larger one",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const client = yield* dialRaw(clientDial(url, serverIdOf(route.routeSecret)));
          const data = yield* dialRaw(serverDial(route, ConnectionId.make("raw")));
          const largest = new Uint8Array(maxMessageBytes);
          for (const [from, to] of [
            [client, data],
            [data, client],
          ] as const) {
            yield* from.send(largest);
            assert.strictEqual((yield* to.next).length, largest.length);
          }
          yield* client.send(new Uint8Array(maxMessageBytes + 1));
          assert.strictEqual(yield* client.closed, 1009);
        }),
      patience,
    );

    it.effect(
      "forwards a message as large as the largest record of the channel",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const client = yield* dialRaw(clientDial(url, serverIdOf(route.routeSecret)));
          const data = yield* dialRaw(serverDial(route, ConnectionId.make("raw")));
          const largest = new Uint8Array(maxRecordBytes);
          for (const [from, to] of [
            [client, data],
            [data, client],
          ] as const) {
            yield* from.send(largest);
            assert.strictEqual((yield* to.next).length, largest.length);
          }
        }),
      patience,
    );

    it.effect(
      "closes a client with 1012 when its server end goes away",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const server = yield* startServerEnd(url);
          const connecting = yield* Effect.forkScoped(dialIn(url, server));
          yield* Effect.gen(function* () {
            const accepted = yield* server.accept;
            yield* accepted.admit({ _tag: "Accepted" });
            yield* Fiber.join(connecting);
          }).pipe(Effect.scoped);
          const { pull } = yield* io((yield* Fiber.join(connecting)).socket);
          assert.strictEqual(yield* closeCode(pull), 1012);
        }),
      patience,
    );

    it.effect(
      "answers a client that hangs up, and closes its server end with 1001",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const client = yield* dialRaw(clientDial(url, serverIdOf(route.routeSecret)));
          const data = yield* dialRaw(serverDial(route, ConnectionId.make("raw")));
          assert.strictEqual(yield* client.close, 1000);
          assert.strictEqual(yield* data.closed, 1001);
        }),
      patience,
    );

    it.effect(
      "counts a client it closed as gone, though the client never answers the close",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const connectionId = ConnectionId.make("raw");
          const dial = clientDial(url, serverIdOf(route.routeSecret));
          const control = yield* dialRaw(serverDial(route));
          yield* control.control;
          const silent = yield* dialByHand(dial);
          assert.deepStrictEqual(yield* control.control, { type: "connected", connectionId });
          yield* (yield* dialRaw(serverDial(route, connectionId))).close;
          assert.strictEqual(yield* silent.closed, 1012);
          assert.deepStrictEqual(yield* control.control, { type: "disconnected", connectionId });
          const next = yield* dialRaw(serverDial(route));
          assert.deepStrictEqual(yield* next.control, { type: "sync", connectionIds: [] });

          yield* silent.send("binary", new Uint8Array(100));
          const second = yield* dialRaw(dial);
          assert.deepStrictEqual(yield* next.control, { type: "connected", connectionId });
          const data = yield* dialRaw(serverDial(route, connectionId));
          yield* silent.send("close", new Uint8Array([3, 232]));
          yield* silent.hungUp;
          yield* second.send("from the second");
          assert.strictEqual(yield* data.next, "from the second");
          yield* second.close;
          assert.deepStrictEqual(yield* next.control, { type: "disconnected", connectionId });
        }),
      patience,
    );

    it.effect(
      "counts a data connection it replaced as gone, though the server end never answers the close",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const dial = serverDial(route, ConnectionId.make("raw"));
          const client = yield* dialByHand(clientDial(url, serverIdOf(route.routeSecret)));
          const silent = yield* dialByHand(dial);
          const data = yield* dialByHand(dial);
          assert.strictEqual(yield* silent.closed, 1008);
          yield* silent.send("binary", new TextEncoder().encode("from the replaced"));
          yield* data.send("binary", new TextEncoder().encode("from the new"));
          assert.strictEqual(yield* client.next, "from the new");
          yield* data.send("close", new Uint8Array([3, 232]));
          assert.strictEqual(yield* client.closed, 1012);
        }),
      patience,
    );

    it.effect(
      "counts a client that breaks the websocket protocol as gone",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const connectionId = ConnectionId.make("raw");
          const control = yield* dialRaw(serverDial(route));
          yield* control.control;
          const client = yield* dialByHand(clientDial(url, serverIdOf(route.routeSecret)));
          yield* control.control;
          const data = yield* dialByHand(serverDial(route, connectionId));
          yield* client.send("reserved");
          assert.deepStrictEqual(yield* control.control, { type: "disconnected", connectionId });
          assert.strictEqual(yield* data.closed, 1001);
        }),
      patience,
    );

    it.effect(
      "a second control connection replaces the first, which closes with 1008",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const server = yield* startServerEnd(url);
          const second = yield* dialRaw(serverDial(server.route));
          assert.deepStrictEqual(yield* second.control, { type: "sync", connectionIds: [] });
          assert.strictEqual(yield* server.control.closed, 1008);
        }),
      patience,
    );

    it.effect(
      "keeps two servers apart, even for clients with the same connection id",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const connectionId = ConnectionId.make("raw");
          const routes = [newRoute(url), newRoute(url)];
          const pairs = yield* Effect.forEach(routes, (route) =>
            Effect.gen(function* () {
              const control = yield* dialRaw(serverDial(route));
              yield* control.control;
              const client = yield* dialRaw(clientDial(url, serverIdOf(route.routeSecret)));
              assert.deepStrictEqual(yield* control.control, { type: "connected", connectionId });
              return { control, client, data: yield* dialRaw(serverDial(route, connectionId)) };
            }),
          );
          for (const [index, { client, data }] of pairs.entries()) {
            yield* client.send(`to server ${index}`);
            yield* data.send(`to client ${index}`);
          }
          for (const [index, { control, client, data }] of pairs.entries()) {
            assert.strictEqual(yield* data.next, `to server ${index}`);
            assert.strictEqual(yield* client.next, `to client ${index}`);
            yield* client.close;
            assert.deepStrictEqual(
              yield* control.control,
              { type: "disconnected", connectionId },
              "the control connection heard of no other client",
            );
          }
        }),
      patience,
    );

    it.effect(
      "refuses a server end without its route secret, and keeps the registered one",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const server = yield* startServerEnd(url);
          const connectionId = ConnectionId.make("raw");
          const mine = serverDial(server.route);
          const { headers } = serverDial(newRoute(url));
          for (const target of [mine.url, serverDial(server.route, connectionId).url]) {
            const status = (sent: Record<string, string>) =>
              HttpClient.get(target.replace("ws:", "http:"), { headers: sent }).pipe(
                Effect.map((response) => response.status),
                Effect.provide(FetchHttpClient.layer),
              );
            assert.strictEqual(yield* status({}), 401);
            assert.strictEqual(yield* status({ authorization: "Bearer c2hvcnQ" }), 401);
            assert.strictEqual(yield* status(headers), 403);
            assert.strictEqual(yield* status(mine.headers), 426);
            assert.strictEqual(yield* Effect.flip(dialRaw({ url: target })), "refused");
            assert.strictEqual(yield* Effect.flip(dialRaw({ url: target, headers })), "refused");
          }
          yield* dialRaw(clientDial(url, server.serverId));
          assert.deepStrictEqual(yield* server.control.control, {
            type: "connected",
            connectionId,
          });
        }),
      patience,
    );

    it.effect(
      "refuses a second client on a connection id in use, and keeps the first",
      () =>
        Effect.gen(function* () {
          const { url } = yield* Relay;
          const route = newRoute(url);
          const dial = clientDial(url, serverIdOf(route.routeSecret));
          const first = yield* dialRaw(dial);
          assert.strictEqual(yield* Effect.flip(dialRaw(dial)), "refused");
          const data = yield* dialRaw(serverDial(route, ConnectionId.make("raw")));
          yield* data.send("for the first");
          assert.strictEqual(yield* first.next, "for the first");
        }),
      patience,
    );
  });
