import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as TestClock from "effect/testing/TestClock";
import { type Endpoint, NotRunning } from "@usepico/server/protocol";
import { fakeServer, token } from "../test/server.ts";
import { failing, refused } from "../test/sockets.ts";
import { open, type OpenSocket } from "@usepico/mobile/app";

const said = (reason: Parameters<typeof NotRunning.make>[0]["reason"]) =>
  new NotRunning({ reason }).message;

const problemOf = (endpoint: Endpoint, openSocket: OpenSocket) =>
  Effect.map(
    open(endpoint, () => undefined, openSocket),
    (opened) => (opened._tag === "Unreachable" ? opened.problem : "connected"),
  );

// Answers every request with 401, as pico/server answers a wrong token.
const refusingToken = Effect.gen(function* () {
  const http = yield* BunHttpServer.make({ hostname: "127.0.0.1", port: 0 });
  if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
  yield* http.serve(Effect.succeed(HttpServerResponse.empty({ status: 401 })));
  return http.address.port;
});

describe("open", () => {
  // The port here takes connections, so a plain HTTP request would say otherwise.
  it.effect.each([
    ["after an error event", ["error", refused]],
    ["before an error event", [refused, "error"]],
    ["with no error event", [refused]],
  ] as const)(
    "says nothing listens when the websocket closes because the connection was refused, %s",
    ([, steps]) =>
      Effect.gen(function* () {
        const { endpoint } = yield* fakeServer([]);
        const problem = yield* problemOf(endpoint, failing(...steps));
        expect(problem).toBe(said({ _tag: "NothingListens", port: endpoint.port }));
      }).pipe(Effect.scoped),
  );

  // On iOS a websocket that a 401 refused closes with no reason. The stand-in server answers a
  // plain request with 400, where pico/server answers a wrong token with 401.
  it.effect("asks the port with a plain HTTP request when the close reason names no refusal", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* fakeServer([]);
      const problem = yield* problemOf(endpoint, failing("error", { close: "" }));
      expect(problem).toBe(
        `cannot reach pico/server on port ${endpoint.port}: the websocket did not open, and a plain HTTP request got status 400`,
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the port with a plain HTTP request a second after an error that no close follows",
    () =>
      Effect.gen(function* () {
        const port = yield* refusingToken;
        const opening = yield* Effect.forkChild(problemOf({ port, token }, failing("error")));
        for (let elapsed = 0; elapsed < 1000; elapsed += 10) yield* TestClock.adjust("10 millis");
        expect(yield* Fiber.join(opening)).toBe(said({ _tag: "TokenRefused", port }));
      }).pipe(Effect.scoped),
  );
});
