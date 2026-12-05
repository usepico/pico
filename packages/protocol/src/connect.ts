import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { NotRunning, type NotRunningReason } from "./not-running.ts";
import { PicoRpcs } from "./pico-rpcs.ts";
import { ProtocolMismatch } from "./protocol-mismatch.ts";
import { protocolVersion } from "./protocol-version.ts";

interface Daemon {
  readonly port: number;
  readonly token: string;
  readonly pid?: number;
}

export const daemonUrl = (port: number) => `ws://127.0.0.1:${port}/rpc`;

const answerWithin = Duration.seconds(10);

// Bun's close() waits about 30 s for a frozen daemon's close frame and keeps the process alive.
const webSocket = (url: string) =>
  Layer.effect(
    Socket.Socket,
    Socket.fromWebSocket(
      Effect.acquireRelease(
        Effect.sync(() => new WebSocket(url)),
        (socket) => Effect.sync(() => socket.terminate()),
      ),
      { openTimeout: answerWithin },
    ),
  );

const tokenQuery = (daemon: Daemon) => `?token=${encodeURIComponent(daemon.token)}`;

const noAnswer = (daemon: Daemon): NotRunningReason => ({
  _tag: "NoAnswer",
  port: daemon.port,
  ...(daemon.pid === undefined ? {} : { pid: daemon.pid }),
  after: answerWithin,
});

const isRefused = Schema.is(Schema.Struct({ code: Schema.Literal("ECONNREFUSED") }));

// Bun's fetch goes through the proxy that HTTP_PROXY or ALL_PROXY names unless proxy is false.
const probeInit: BunFetchRequestInit = { redirect: "manual", proxy: false };

// A websocket that fails to open reports no status, so one plain request to the same URL with the
// same token tells a free port from a process that refuses the token.
const unopened = (daemon: Daemon): Effect.Effect<NotRunningReason> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.withScope(client).get(`http://127.0.0.1:${daemon.port}/rpc${tokenQuery(daemon)}`),
  ).pipe(
    Effect.map(({ status }): NotRunningReason =>
      status === 401
        ? { _tag: "TokenRefused", port: daemon.port }
        : {
            _tag: "Other",
            port: daemon.port,
            detail: `the websocket did not open, and a plain HTTP request got status ${status}`,
          },
    ),
    // An unscoped response keeps its connection open until garbage collection.
    Effect.scoped,
    Effect.catch((error) =>
      Effect.succeed<NotRunningReason>(
        isRefused(error.reason.cause)
          ? { _tag: "NothingListens", port: daemon.port }
          : {
              _tag: "Other",
              port: daemon.port,
              detail: `the websocket did not open, and a plain HTTP request failed with ${error.reason._tag}`,
            },
      ),
    ),
    Effect.timeoutOrElse({
      duration: answerWithin,
      orElse: () => Effect.succeed(noAnswer(daemon)),
    }),
    Effect.provideService(FetchHttpClient.RequestInit, probeInit),
    Effect.provide(FetchHttpClient.layer),
  );

const other = (daemon: Daemon, detail: string) =>
  Effect.fail(new NotRunning({ reason: { _tag: "Other", port: daemon.port, detail } }));

const unreachable = (
  daemon: Daemon,
  error: RpcClientError.RpcClientError,
  pingTimedOut: boolean,
) => {
  if (pingTimedOut) return Effect.fail(new NotRunning({ reason: noAnswer(daemon) }));
  switch (error.reason._tag) {
    case "RpcClientDefect":
      return Effect.die(error);
    case "SocketOpenError":
      return Effect.flatMap(
        error.reason.kind === "Timeout" ? Effect.succeed(noAnswer(daemon)) : unopened(daemon),
        (reason) => Effect.fail(new NotRunning({ reason })),
      );
    case "SocketCloseError":
      return other(
        daemon,
        `the connection closed with code ${error.reason.code} before the daemon answered`,
      );
    default:
      return other(
        daemon,
        `the connection failed with ${error.reason._tag} before the daemon answered`,
      );
  }
};

const opened = (daemon: Daemon) =>
  Effect.gen(function* () {
    const url = `${daemonUrl(daemon.port)}${tokenQuery(daemon)}`;
    const pingTimedOut = yield* Ref.make(false);
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket({
        retryPolicy: Schedule.recurs(0),
        onPingTimeout: Ref.set(pingTimedOut, true),
      }).pipe(Layer.provide(webSocket(url)), Layer.provide(RpcSerialization.layerNdjson)),
    );
    const client = yield* Effect.provideContext(RpcClient.make(PicoRpcs), protocol);
    const answer = yield* client
      .Initialize({ protocolVersion })
      .pipe(
        Effect.catch((error) =>
          Effect.flatMap(Ref.get(pingTimedOut), (silent) => unreachable(daemon, error, silent)),
        ),
      );
    if (answer.protocolVersion !== protocolVersion)
      return yield* new ProtocolMismatch({
        daemon: answer.protocolVersion,
        client: protocolVersion,
      });
    return client;
  });

export const connect = (daemon: Daemon) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    return yield* opened(daemon).pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });
