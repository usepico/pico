import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { PicoRpcs } from "@pico/protocol";

// A daemon that answers a request without its token, or any other request it cannot upgrade, with
// the refusal status, 401 unless given.
export const daemonDouble = (options: {
  readonly token: string;
  readonly version: number;
  readonly refusal?: number;
}) =>
  Effect.gen(function* () {
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
    });
    const served = yield* Layer.build(
      Layer.merge(
        PicoRpcs.toLayer({
          Initialize: () => Effect.succeed({ protocolVersion: options.version }),
          Call: ({ action }) => Effect.succeed({ _tag: "Success", output: { action } }),
          Subscribe: () => Stream.empty,
        }),
        RpcSerialization.layerNdjson,
      ),
    );
    const rpc = yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served);
    const requested: Array<string> = [];
    yield* server.serve(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        requested.push(request.url);
        const url = new URL(request.url, "http://127.0.0.1");
        return url.pathname === "/rpc" && url.searchParams.get("token") === options.token
          ? yield* rpc
          : HttpServerResponse.empty({ status: options.refusal ?? 401 });
      }).pipe(Effect.interruptible),
    );
    const { address } = server;
    return {
      port: address._tag === "UnixPathAddress" ? 0 : address.port,
      requested,
    };
  });
