import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { NotRunning } from "./not-running.ts";
import { PicoRpcs } from "./pico-rpcs.ts";
import { ProtocolMismatch } from "./protocol-mismatch.ts";
import { protocolVersion } from "./protocol-version.ts";

export const daemonUrl = (port: number) => `ws://127.0.0.1:${port}/rpc`;

const opened = (daemon: { readonly port: number; readonly token: string }) =>
  Effect.gen(function* () {
    const url = `${daemonUrl(daemon.port)}?token=${encodeURIComponent(daemon.token)}`;
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Socket.layerWebSocket(url)),
        Layer.provide(Socket.layerWebSocketConstructorGlobal),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
    );
    const client = yield* Effect.provideContext(RpcClient.make(PicoRpcs), protocol);
    const answer = yield* client
      .Initialize({ protocolVersion })
      .pipe(Effect.mapError((error) => new NotRunning({ message: error.message })));
    if (answer.protocolVersion !== protocolVersion)
      return yield* new ProtocolMismatch({
        daemon: answer.protocolVersion,
        client: protocolVersion,
      });
    return client;
  });

export const connect = (daemon: { readonly port: number; readonly token: string }) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    return yield* opened(daemon).pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });
