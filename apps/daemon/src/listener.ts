import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import type * as Host from "@pico/host";
import { handlers, PicoRpcs } from "@pico/protocol";
import { rpcRoute } from "./rpc-route.ts";

export const listen = (options: {
  readonly client: Host.Client["Service"];
  readonly token: string;
  readonly idleSeconds: number;
  readonly maxRequestBytes: number;
}) =>
  Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.logInfo("stopped listening"));
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
      websocket: {
        idleTimeout: options.idleSeconds,
        sendPings: true,
        maxPayloadLength: options.maxRequestBytes,
      },
    });
    const { address } = server;
    if (address._tag === "UnixPathAddress")
      return yield* Effect.die(new Error("the daemon listens on TCP, not on a Unix socket"));
    const served = yield* Layer.build(
      Layer.merge(
        handlers({ call: options.client.call, subscribe: options.client.subscribe }),
        RpcSerialization.layerNdjson,
      ),
    );
    const rpc = yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served);
    yield* server.serve(rpcRoute(rpc, options.token));
    yield* Effect.logInfo(`listening on ${server.address.toString()}`);
    return address.port;
  });
