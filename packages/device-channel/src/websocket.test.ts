import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { HostSocket } from "../test/host-socket.ts";
import { type Accepted, accept, connect, generateNoiseKeyPair } from "./index.ts";

const listen = Effect.fnUntraced(function* (keyPair = generateNoiseKeyPair()) {
  const scope = yield* Effect.scope;
  const run = Effect.runForkWith(yield* Effect.context<never>());
  const accepted = yield* Deferred.make<Accepted, unknown>();
  const hosts = new WeakMap<object, HostSocket>();
  const server = Bun.serve({
    port: 0,
    fetch: (request, upgrading) => (upgrading.upgrade(request) ? undefined : new Response("no")),
    websocket: {
      open: (peer) => {
        const websocket = new HostSocket(peer);
        hosts.set(peer, websocket);
        run(
          accept({ websocket, keyPair }).pipe(
            Scope.provide(scope),
            Effect.flatMap((each) => Deferred.succeed(accepted, each)),
            Effect.catch((error) => Deferred.fail(accepted, error)),
          ),
        );
      },
      message: (peer, data) =>
        hosts.get(peer)?.receive(typeof data === "string" ? data : new Uint8Array(data)),
      close: (peer, code, reason) => hosts.get(peer)?.end(code, reason),
    },
  });
  yield* Effect.addFinalizer(() => Effect.promise(() => server.stop(true)));
  return { url: `ws://127.0.0.1:${server.port}`, keyPair, accepted };
});

const local = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | Socket.WebSocketConstructor>) =>
  effect.pipe(
    Effect.provideService(Socket.WebSocketConstructor, (url) => new WebSocket(url)),
    Effect.scoped,
  );

it.effect("connect and accept complete a handshake over a local websocket server", () =>
  local(
    Effect.gen(function* () {
      const host = yield* listen();
      const auth = { _tag: "Pair", secret: "from-the-link", deviceName: "phone" } as const;
      const [connected] = yield* Effect.all(
        [
          connect({ url: host.url, hostKey: host.keyPair.publicKey, auth }),
          Effect.flatMap(Deferred.await(host.accepted), (accepted) => {
            assert.deepStrictEqual(accepted.auth, auth);
            return accepted.admit({
              _tag: "Paired",
              deviceId: "d1",
              token: "t1",
              hostName: "Harbor",
            });
          }),
        ],
        { concurrency: 2 },
      );
      assert.deepStrictEqual(connected.reply, {
        _tag: "Paired",
        deviceId: "d1",
        token: "t1",
        hostName: "Harbor",
      });
    }),
  ),
);

it.effect("connect fails with HandshakeFailed against a host that holds another key", () =>
  local(
    Effect.gen(function* () {
      const host = yield* listen();
      const error = yield* Effect.flip(
        connect({
          url: host.url,
          hostKey: generateNoiseKeyPair().publicKey,
          auth: { _tag: "Resume", deviceId: "d1", token: "t1" },
        }),
      );
      assert.strictEqual(error._tag, "HandshakeFailed");
    }),
  ),
);
