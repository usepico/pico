import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { type Call, PicoRpcs } from "@pico/protocol";

const doubleToken = "a-token-of-the-double-a-token-of-the-double";

type Outcome = typeof Call.successSchema.Type;

// A daemon in the test's own process. It speaks the given protocol version, answers every Call with
// the given answer, takes messages up to the given bytes, and counts the connections it accepts.
// drop closes the connections it holds and every later one, and returns once the first has closed.
export const daemonDouble = (
  home: string,
  options: {
    readonly version?: number;
    readonly answer?: Effect.Effect<Outcome>;
    readonly maxRequestBytes?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const version = options.version ?? 2;
    const answer = options.answer ?? Effect.succeed({ _tag: "Success", output: null });
    const dropping = yield* Deferred.make<void>();
    const closed = yield* Deferred.make<void>();
    const reconnected = yield* Deferred.make<void>();
    let connections = 0;
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
      ...(options.maxRequestBytes === undefined
        ? {}
        : { websocket: { maxPayloadLength: options.maxRequestBytes } }),
    });
    const served = yield* Layer.build(
      Layer.merge(
        PicoRpcs.toLayer({
          Initialize: () => Effect.succeed({ protocolVersion: version }),
          Call: () => answer,
          Subscribe: () => Stream.empty,
        }),
        RpcSerialization.layerNdjson,
      ),
    );
    yield* server.serve(
      Effect.gen(function* () {
        connections += 1;
        if (connections > 1) yield* Deferred.succeed(reconnected, undefined);
        return yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served);
      }).pipe(
        Effect.flatten,
        Effect.raceFirst(Effect.andThen(Deferred.await(dropping), Effect.interrupt)),
        Effect.interruptible,
        Effect.ensuring(Deferred.succeed(closed, undefined)),
      ),
    );
    const { address } = server;
    const port = address._tag === "UnixPathAddress" ? 0 : address.port;
    yield* Effect.promise(() =>
      Bun.write(
        `${home}/state/daemon.json`,
        `{"pid":4242,"port":${port},"token":"${doubleToken}","protocolVersion":${version}}`,
      ),
    );
    return {
      port,
      connections: Effect.sync(() => connections),
      drop: Effect.andThen(Deferred.succeed(dropping, undefined), Deferred.await(closed)),
      reconnected: Deferred.await(reconnected),
    };
  });

export const brokenAnswer = Effect.die(new Error("the daemon double broke"));

// A server that answers every frame with a line that is not JSON, so the client cannot decode it.
export const garbledDouble = (home: string) =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request, server) =>
            server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
          websocket: { message: (socket) => void socket.send("this is not json\n") },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    );
    yield* Effect.promise(() =>
      Bun.write(
        `${home}/state/daemon.json`,
        `{"pid":4242,"port":${server.port},"token":"${doubleToken}","protocolVersion":2}`,
      ),
    );
  });

// A proxy that counts the connections it takes and answers whatever it gets with 401.
export const proxyDouble = Effect.gen(function* () {
  let connections = 0;
  const listener = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open: () => {
            connections += 1;
          },
          data: (socket) => {
            socket.end(
              "HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
            );
          },
        },
      }),
    ),
    (listener) => Effect.sync(() => listener.stop(true)),
  );
  return {
    url: `http://127.0.0.1:${listener.port}`,
    connections: Effect.sync(() => connections),
  };
});
