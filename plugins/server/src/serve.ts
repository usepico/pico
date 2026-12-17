import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Hooks, Kernel } from "@usepico/kernel-api";
import { ServerApi } from "./api.ts";
import { protocolVersion, ServerRpcs } from "./protocol.ts";
import { readLastEndpoint, writeLastEndpoint } from "./last-endpoint.ts";
import { removeServerFile, writeServerFile } from "./server-file.ts";
import { tokenMatches } from "./token.ts";

const rootsWithin = Duration.seconds(5);

const roots = Hooks.run(ServerApi.hooks.roots, []).pipe(
  Effect.map((calls) => calls.map(({ action, input }) => ({ action, input }))),
  Effect.timeoutOrElse({
    duration: rootsWithin,
    orElse: () =>
      Effect.as(
        Effect.logWarning(
          `the pico/server/roots hook did not finish within ${Duration.format(rootsWithin)}; Initialize answers no roots`,
        ),
        [],
      ),
  }),
);

const handlers = ServerRpcs.toLayer({
  Initialize: (peer) =>
    peer.protocolVersion === protocolVersion
      ? Effect.map(roots, (roots) => ({ protocolVersion, roots }))
      : Effect.succeed({ protocolVersion }),
  Call: ({ action, input, timeout }) =>
    Kernel.call(action, input, timeout === undefined ? {} : { timeout }),
  Subscribe: ({ action, input }) =>
    Stream.unwrap(
      Effect.map(Kernel.subscribe(action, input), (items) =>
        Stream.concat(
          Stream.succeed({ _tag: "Ready" } as const),
          Stream.map(items, (value) => ({ _tag: "Item", value }) as const),
        ),
      ),
    ),
});

const route = (
  rpc: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >,
  token: string,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = new URL(request.url, "http://127.0.0.1");
    if (!tokenMatches(token, url.searchParams.get("token")))
      return HttpServerResponse.empty({ status: 401 });
    if (url.pathname !== "/rpc") return HttpServerResponse.empty({ status: 404 });
    return yield* rpc;
  }).pipe(Effect.interruptible);

const listenOn = (port: number) =>
  BunHttpServer.make({ hostname: "127.0.0.1", port, disablePreemptiveShutdown: true });

const isInUse = Schema.is(Schema.Struct({ code: Schema.Literal("EADDRINUSE") }));

// Bun.serve throws when it cannot listen, which BunHttpServer.make passes on as a defect.
const listen = (port: number | undefined) =>
  port === undefined
    ? listenOn(0)
    : listenOn(port).pipe(
        Effect.catchDefect((defect) => (isInUse(defect) ? listenOn(0) : Effect.die(defect))),
      );

export const serve = (dataDir: string) =>
  Effect.gen(function* () {
    const last = yield* readLastEndpoint(dataDir);
    const server = yield* listen(last.port);
    if (server.address._tag === "UnixPathAddress")
      return yield* Effect.die("pico/server listens on TCP, not on a Unix socket");
    const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
    const rpc = yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served);
    yield* server.serve(route(rpc, last.token));
    const endpoint = { port: server.address.port, token: last.token };
    yield* writeLastEndpoint(dataDir, endpoint);
    yield* Effect.addFinalizer(() => removeServerFile(dataDir, endpoint));
    yield* writeServerFile(dataDir, endpoint);
  });
