// A stand-in pico/server: it speaks the protocol on a port of this machine, answers Initialize,
// and counts the Initialize requests. Closing its scope stops it the way pico/server stops:
// sockets close.
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { protocolVersion, ServerRpcs } from "@usepico/server/protocol";

export const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

// Listens on the given port, else a free one.
export const fakeServer = (port = 0) =>
  Effect.gen(function* () {
    const http = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port,
      gracefulShutdownTimeout: "100 millis",
    });
    if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
    let initialized = 0;
    const handlers = ServerRpcs.toLayer({
      Initialize: () =>
        Effect.sync(() => {
          initialized += 1;
          return { protocolVersion };
        }),
      Call: () => Effect.die("the app calls no action"),
      Subscribe: () => Stream.die("the app subscribes to no action"),
    });
    const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
    yield* http.serve(
      yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served),
    );
    return { endpoint: { port: http.address.port, token }, initialized: () => initialized };
  });

// A process on the given port that answers every request with the given status: 401 as a
// pico/server with another token does, 404 as a web server that took the port does. It writes the
// response itself, since happy-dom's Response is not one Bun can send, and lets any origin read it,
// since happy-dom's fetch asks first as a browser does.
export const answeringServer = (port: number, status: string) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port,
        socket: {
          data: (socket, request) => {
            const line = new TextDecoder().decode(request).startsWith("OPTIONS ")
              ? "204 No Content"
              : status;
            socket.end(
              `HTTP/1.1 ${line}\r\naccess-control-allow-origin: *\r\naccess-control-allow-headers: *\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`,
            );
          },
        },
      }),
    ),
    (listener) => Effect.sync(() => listener.stop(true)),
  );
