import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcClientError from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import type { ActionFailed, Outcome } from "@usepico/kernel-api";
import { Disconnected } from "./disconnected.ts";
import { type Endpoint, socketUrl } from "./endpoint.ts";
import { NotRunning, type NotRunningReason } from "./not-running.ts";
import { answerWithin, noAnswer } from "./probe.ts";
import { ServerRpcs } from "./protocol.ts";

export interface Client {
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

// How a client opens a websocket where it runs, and how it explains a websocket that did not open.
export interface Transport {
  readonly socket: (url: string, openTimeout: Duration.Duration) => Layer.Layer<Socket.Socket>;
  readonly unopened: (endpoint: Endpoint) => Effect.Effect<NotRunningReason>;
}

const other = (endpoint: Endpoint, detail: string) =>
  Effect.fail(new NotRunning({ reason: { _tag: "Other", port: endpoint.port, detail } }));

const unreachable = (
  transport: Transport,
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
        error.reason.kind === "Timeout"
          ? Effect.succeed(noAnswer(endpoint))
          : transport.unopened(endpoint),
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

const closed = new Disconnected({ detail: "the connection closed" });

const opened = (transport: Transport, endpoint: Endpoint) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const pingTimedOut = yield* Ref.make(false);
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket({
        retryPolicy: Schedule.recurs(0),
        onPingTimeout: Ref.set(pingTimedOut, true),
      }).pipe(
        Layer.provide(transport.socket(socketUrl(endpoint), answerWithin)),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
    );
    const rpc = yield* Effect.provideContext(RpcClient.make(ServerRpcs), protocol);
    yield* rpc.Initialize().pipe(
      Effect.catch((error) =>
        Effect.flatMap(Ref.get(pingTimedOut), (silent) =>
          unreachable(transport, endpoint, error, silent),
        ),
      ),
      Effect.timeoutOrElse({
        duration: answerWithin,
        orElse: () => Effect.fail(new NotRunning({ reason: noAnswer(endpoint) })),
      }),
    );
    // When its scope closes, the RPC client interrupts requests whose callers nothing interrupted.
    const isClosed = <E>(cause: Cause.Cause<E>) =>
      scope.state._tag === "Closed" && Cause.hasInterruptsOnly(cause);
    const call = (payload: Parameters<typeof rpc.Call>[0]) =>
      rpc.Call(payload).pipe(
        Effect.catch(disconnected),
        Effect.catchCauseIf(isClosed, () => Effect.fail(closed)),
      );
    const client: Client = {
      call: (action, input, { timeout } = {}) => {
        if (timeout === undefined) return call({ action, input });
        const millis = Math.ceil(Duration.toMillis(timeout));
        if (!Number.isFinite(millis) || millis <= 0)
          return Effect.succeed<Outcome>({
            _tag: "Failure",
            code: "invalid",
            message: `invalid timeout for ${action}: pico/server needs a finite timeout above zero, not ${Duration.format(timeout)}`,
          });
        return call({ action, input, timeout: Duration.millis(millis) });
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
              Stream.catchCauseIf(isClosed, () => Stream.fail(closed)),
            );
          }).pipe(
            Effect.catchTags({
              RpcClientError: disconnected,
              Done: () => Effect.die("pico/server ended a subscription before Ready"),
            }),
            Effect.catchCauseIf(isClosed, () => Effect.fail(closed)),
          ),
        ),
    };
    return client;
  });

export const connectWith = (
  transport: Transport,
  endpoint: Endpoint,
): Effect.Effect<Client, NotRunning, Scope.Scope> => inChildScope(opened(transport, endpoint));
