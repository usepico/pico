import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { NotRunning } from "@usepico/server/protocol";
import { fakeServer, token } from "../test/server.ts";
import { unopenedAfter } from "@usepico/mobile/app";

const said = (reason: Parameters<typeof NotRunning.make>[0]["reason"]) =>
  new NotRunning({ reason }).message;

describe("unopenedAfter", () => {
  // The close reason React Native's WebSocket gave on an iOS 18.3 simulator for a free port. The
  // port here takes connections, so a plain HTTP request would say otherwise.
  it.effect(
    "says nothing listens when the websocket closed because the connection was refused",
    () =>
      Effect.gen(function* () {
        const server = yield* fakeServer([]);
        const port = server.endpoint.port;
        const reason = yield* unopenedAfter(
          "The operation couldn’t be completed. Connection refused",
        )({ port, token });
        expect(said(reason)).toBe(
          `pico/server is not running: nothing listens on port ${port} (its server.json is left from a pico that died)`,
        );
      }).pipe(Effect.scoped),
  );

  // On iOS a websocket that a 401 refused closes with no reason. The stand-in server answers a
  // plain request with 400, where pico/server answers a wrong token with 401.
  it.effect("asks the port with a plain HTTP request for any other close reason", () =>
    Effect.gen(function* () {
      const server = yield* fakeServer([]);
      const port = server.endpoint.port;
      const reason = yield* unopenedAfter("")({ port, token: "A".repeat(43) });
      expect(said(reason)).toBe(
        `cannot reach pico/server on port ${port}: the websocket did not open, and a plain HTTP request got status 400`,
      );
    }).pipe(Effect.scoped),
  );
});
