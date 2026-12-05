import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { PicoRpcs } from "@pico/protocol";

// A daemon in the test's own process that speaks the given protocol version, and whose every Call
// either answers null or, when it is broken, ends with a defect.
export const daemonDouble = (home: string, version: number, broken = false) =>
  Effect.gen(function* () {
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
    });
    const served = yield* Layer.build(
      Layer.merge(
        PicoRpcs.toLayer({
          Initialize: () => Effect.succeed({ protocolVersion: version }),
          Call: () =>
            broken
              ? Effect.die(new Error("the daemon double broke"))
              : Effect.succeed({ _tag: "Success", output: null }),
          Subscribe: () => Stream.empty,
        }),
        RpcSerialization.layerNdjson,
      ),
    );
    yield* server.serve(
      Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served).pipe(
        Effect.flatten,
        Effect.interruptible,
      ),
    );
    const { address } = server;
    const port = address._tag === "UnixPathAddress" ? 0 : address.port;
    yield* Effect.promise(() =>
      Bun.write(
        `${home}/state/daemon.json`,
        `{"pid":4242,"port":${port},"token":"a-token-of-the-double","protocolVersion":${version}}`,
      ),
    );
    return { port };
  });
