import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type { ActionFailed, Outcome } from "@usepico/kernel-api";
import type { Call } from "@usepico/ui-api";
import { Disconnected } from "./disconnected.ts";
import { NotRunning, type NotRunningReason } from "./not-running.ts";
import { ProtocolMismatch } from "./protocol-mismatch.ts";
import { protocolVersion, ServerRpcs } from "./protocol.ts";
import type { Endpoint } from "./server-file.ts";

export { Disconnected } from "./disconnected.ts";
export { NotRunning } from "./not-running.ts";
export { protocolVersion, ServerRpcs } from "./protocol.ts";
export { ProtocolMismatch } from "./protocol-mismatch.ts";
export { type Endpoint, readEndpoint } from "./server-file.ts";

export interface Client {
  readonly roots: ReadonlyArray<Call>;
  readonly call: (
    action: string,
    input: Schema.Json,
    options?: { readonly timeout?: Duration.Duration },
  ) => Effect.Effect<Outcome, Disconnected>;
  readonly subscribe: (
    action: string,
    input: Schema.Json,
  ) => Effect.Effect<
    Stream.Stream<Schema.Json, ActionFailed | Disconnected>,
    ActionFailed | Disconnected,
    Scope.Scope
  >;
}

const answerWithin = Duration.seconds(10);

// Bun's close() waits about 30 s for a frozen server's close frame and keeps the process alive.
const webSocket = (url: string) =>
  Layer.effect(
    Socket.Socket,
    Socket.fromWebSocket(
      Effect.acquireRelease(
        Effect.sync(() => new WebSocket(url)),
        (socket) => Effect.sync(() => socket.terminate()),
      ),
      { openTimeout: answerWithin, disableReconnects: true },
    ),
  );

const tokenQuery = (endpoint: Endpoint) => `?token=${encodeURIComponent(endpoint.token)}`;

const noAnswer = (endpoint: Endpoint): NotRunningReason => ({
  _tag: "NoAnswer",
  port: endpoint.port,
  after: answerWithin,
});

const isRefused = Schema.is(Schema.Struct({ code: Schema.Literal("ECONNREFUSED") }));

// Bun's fetch goes through the proxy that HTTP_PROXY or ALL_PROXY names unless proxy is false.
const probeInit: BunFetchRequestInit = { redirect: "manual", proxy: false };

// A websocket that fails to open reports no status, so one plain request to the same URL with the
// same token tells a free port from a process that refuses the token.
const unopened = (endpoint: Endpoint): Effect.Effect<NotRunningReason> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.withScope(client).get(
      `http://127.0.0.1:${endpoint.port}/rpc${tokenQuery(endpoint)}`,
    ),
  ).pipe(
    Effect.map(({ status }): NotRunningReason =>
      status === 401
        ? { _tag: "TokenRefused", port: endpoint.port }
        : {
            _tag: "Other",
            port: endpoint.port,
            detail: `the websocket did not open, and a plain HTTP request got status ${status}`,
          },
    ),
    // An unscoped response keeps its connection open until garbage collection.
    Effect.scoped,
    Effect.catch((error) =>
      Effect.succeed<NotRunningReason>(
        isRefused(error.reason.cause)
          ? { _tag: "NothingListens", port: endpoint.port }
          : {
              _tag: "Other",
              port: endpoint.port,
              detail: `the websocket did not open, and a plain HTTP request failed with ${error.reason._tag}`,
            },
      ),
    ),
    Effect.timeoutOrElse({
      duration: answerWithin,
      orElse: () => Effect.succeed(noAnswer(endpoint)),
    }),
    Effect.provideService(FetchHttpClient.RequestInit, probeInit),
    Effect.provide(FetchHttpClient.layer),
  );

const other = (endpoint: Endpoint, detail: string) =>
  Effect.fail(new NotRunning({ reason: { _tag: "Other", port: endpoint.port, detail } }));

const unreachable = (
  endpoint: Endpoint,
  error: RpcClientError.RpcClientError,
  pingTimedOut: boolean,
) => {
  if (pingTimedOut) return Effect.fail(new NotRunning({ reason: noAnswer(endpoint) }));
  switch (error.reason._tag) {
    case "RpcClientDefect":
      return Effect.die(error);
    case "SocketOpenError":
      return Effect.flatMap(
        error.reason.kind === "Timeout" ? Effect.succeed(noAnswer(endpoint)) : unopened(endpoint),
        (reason) => Effect.fail(new NotRunning({ reason })),
      );
    case "SocketCloseError":
      return other(
        endpoint,
        `the connection closed with code ${error.reason.code} before pico/server answered`,
      );
    default:
      return other(
        endpoint,
        `the connection failed with ${error.reason._tag} before pico/server answered`,
      );
  }
};

const inChildScope = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    return yield* effect.pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });

const disconnected = (error: RpcClientError.RpcClientError) =>
  error.reason._tag === "RpcClientDefect"
    ? Effect.die(error)
    : Effect.fail(new Disconnected({ detail: error.message }));

const opened = (endpoint: Endpoint) =>
  Effect.gen(function* () {
    const url = `ws://127.0.0.1:${endpoint.port}/rpc${tokenQuery(endpoint)}`;
    const pingTimedOut = yield* Ref.make(false);
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket({
        retryPolicy: Schedule.recurs(0),
        onPingTimeout: Ref.set(pingTimedOut, true),
      }).pipe(Layer.provide(webSocket(url)), Layer.provide(RpcSerialization.layerNdjson)),
    );
    const rpc = yield* Effect.provideContext(RpcClient.make(ServerRpcs), protocol);
    const answer = yield* rpc.Initialize({ protocolVersion }).pipe(
      Effect.catch((error) =>
        Effect.flatMap(Ref.get(pingTimedOut), (silent) => unreachable(endpoint, error, silent)),
      ),
      Effect.timeoutOrElse({
        duration: answerWithin,
        orElse: () => Effect.fail(new NotRunning({ reason: noAnswer(endpoint) })),
      }),
    );
    if (answer.protocolVersion !== protocolVersion)
      return yield* new ProtocolMismatch({
        server: answer.protocolVersion,
        client: protocolVersion,
      });
    if (answer.roots === undefined)
      return yield* Effect.die(
        `pico/server answered Initialize with protocol version ${protocolVersion} but no roots`,
      );
    const client: Client = {
      roots: answer.roots,
      call: (action, input, { timeout } = {}) => {
        if (timeout === undefined)
          return rpc.Call({ action, input }).pipe(Effect.catch(disconnected));
        const millis = Math.ceil(Duration.toMillis(timeout));
        if (!Number.isFinite(millis) || millis <= 0)
          return Effect.succeed<Outcome>({
            _tag: "Failure",
            code: "invalid",
            message: `invalid timeout for ${action}: pico/server needs a finite timeout above zero, not ${Duration.format(timeout)}`,
          });
        return rpc
          .Call({ action, input, timeout: Duration.millis(millis) })
          .pipe(Effect.catch(disconnected));
      },
      subscribe: (action, input) =>
        inChildScope(
          Effect.gen(function* () {
            const frames = yield* rpc.Subscribe({ action, input }, { asQueue: true });
            const first = yield* Queue.take(frames);
            if (first._tag !== "Ready")
              return yield* Effect.die("pico/server sent an item before Ready");
            return Stream.fromQueue(frames).pipe(
              Stream.mapEffect((frame) =>
                frame._tag === "Item"
                  ? Effect.succeed(frame.value)
                  : Effect.die("pico/server sent Ready twice"),
              ),
              Stream.catchTag("RpcClientError", (error) => Stream.fromEffect(disconnected(error))),
            );
          }).pipe(
            Effect.catchTags({
              RpcClientError: disconnected,
              Done: () => Effect.die("pico/server ended a subscription before Ready"),
            }),
          ),
        ),
    };
    return client;
  });

export const connect = (
  endpoint: Endpoint,
): Effect.Effect<Client, NotRunning | ProtocolMismatch, Scope.Scope> =>
  inChildScope(opened(endpoint));
