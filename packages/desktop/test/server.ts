// A stand-in pico/server: it speaks the protocol on the given port of this machine, else on a free
// one, and answers Initialize. Closing its scope stops it the way pico/server stops: sockets close.
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { protocolVersion, ServerRpcs } from "@usepico/server/protocol";

export const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

export const fakeServer = (port = 0) =>
  Effect.gen(function* () {
    const http = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port,
      gracefulShutdownTimeout: "100 millis",
    });
    if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
    const handlers = ServerRpcs.toLayer({
      Initialize: () => Effect.succeed({ protocolVersion }),
      Call: () => Effect.die("the window calls no action"),
      Subscribe: () => Stream.die("the window subscribes to no action"),
    });
    const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
    yield* http.serve(
      yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served),
    );
    return { endpoint: { port: http.address.port, token } };
  });
