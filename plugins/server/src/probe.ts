import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";
import type { Endpoint } from "./endpoint.ts";
import type { NotRunningReason } from "./not-running.ts";

export const answerWithin = Duration.seconds(10);

export const noAnswer = (endpoint: Endpoint): NotRunningReason => ({
  _tag: "NoAnswer",
  port: endpoint.port,
  after: answerWithin,
});

const refused = Schema.Struct({ code: Schema.Literal("ECONNREFUSED") });
// Bun's fetch fails with the system error itself; Node's fetch wraps it as the cause of a TypeError.
const isRefused = Schema.is(Schema.Union([refused, Schema.Struct({ cause: refused })]));

// Bun's fetch goes through the proxy that HTTP_PROXY or ALL_PROXY names unless proxy is false.
const probeInit: BunFetchRequestInit = { redirect: "manual", proxy: false };

// A websocket that fails to open reports no status, so one plain request to the same URL with the
// same token tells a free port from a process that refuses the token.
export const unopened = (endpoint: Endpoint): Effect.Effect<NotRunningReason> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    HttpClient.withScope(client).get(
      `http://127.0.0.1:${endpoint.port}/rpc?token=${encodeURIComponent(endpoint.token)}`,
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
