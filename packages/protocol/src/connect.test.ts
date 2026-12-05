import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { connect, NotRunning, ProtocolMismatch } from "@pico/protocol";
import {
  badFrameAfterUpgrade,
  daemonDouble,
  silentAfterUpgrade,
  tokenEcho,
  unfinishedRefusal,
} from "../test/daemon-double.ts";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

const notRunning = (daemon: { readonly port: number; readonly token: string }) =>
  Effect.flip(Effect.asVoid(connect(daemon)).pipe(Effect.catchTag("ProtocolMismatch", Effect.die)));

describe("connect", () => {
  it.effect(
    "opens /rpc with the token as a query parameter, checks the daemon's protocol version and gives a client",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble({ token, version: 2 });
        const client = yield* connect({ port: daemon.port, token });
        expect(yield* client.Call({ action: "notes_list", input: {} })).toStrictEqual({
          _tag: "Success",
          output: { action: "notes_list" },
        });
        expect(daemon.requested).toStrictEqual([`/rpc?token=${token}`]);
      }),
  );

  it.effect("fails with ProtocolMismatch naming both versions when the daemon speaks another", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble({ token, version: 3 });
      const error = yield* Effect.flip(Effect.asVoid(connect({ port: daemon.port, token })));
      expect(error).toBeInstanceOf(ProtocolMismatch);
      expect(error.message).toBe(
        "the daemon speaks protocol version 3, and this client speaks version 2",
      );
    }),
  );

  it.effect(
    "fails with NotRunning, TokenRefused, when the process on the port refuses the token, after one plain request with that token",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble({ token, version: 2 });
        const error = yield* notRunning({ port: daemon.port, token: "an-old-token" });
        expect(error).toBeInstanceOf(NotRunning);
        expect(error.reason).toStrictEqual({ _tag: "TokenRefused", port: daemon.port });
        expect(error.message).toBe(
          `the process on port ${daemon.port} refused the token in this home's daemon.json, so the port belongs to another process and this home's daemon is not running`,
        );
        expect(daemon.requested).toStrictEqual([
          "/rpc?token=an-old-token",
          "/rpc?token=an-old-token",
        ]);
      }),
  );

  it.effect("fails with NotRunning, NothingListens, when nothing listens on the port", () =>
    Effect.gen(function* () {
      const port = yield* Effect.scoped(
        Effect.map(daemonDouble({ token, version: 2 }), (daemon) => daemon.port),
      );
      const error = yield* notRunning({ port, token });
      expect(error).toBeInstanceOf(NotRunning);
      expect(error.reason).toStrictEqual({ _tag: "NothingListens", port });
      expect(error.message).toBe(
        `nothing listens on port ${port}, so the daemon is not running and its daemon.json is left from a daemon that died`,
      );
    }),
  );

  it.effect(
    "fails with NotRunning naming the status when the process on the port answers the plain request with another",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble({ token, version: 2, refusal: 503 });
        const error = yield* notRunning({ port: daemon.port, token: "an-old-token" });
        expect(error).toBeInstanceOf(NotRunning);
        expect(error.reason).toStrictEqual({
          _tag: "Other",
          port: daemon.port,
          detail: "the websocket did not open, and a plain HTTP request got status 503",
        });
        expect(error.message).toBe(
          `cannot reach the daemon on port ${daemon.port}: the websocket did not open, and a plain HTTP request got status 503`,
        );
      }),
  );

  it.effect(
    "fails with NotRunning naming the 3xx status, and follows no redirect, when the process on the port answers the plain request with one",
    () =>
      Effect.gen(function* () {
        const elsewhere = yield* daemonDouble({ token: "another-token", version: 2 });
        const daemon = yield* daemonDouble({
          token,
          version: 2,
          refusal: 302,
          location: `http://127.0.0.1:${elsewhere.port}/rpc?token=an-old-token`,
        });
        const error = yield* notRunning({ port: daemon.port, token: "an-old-token" });
        expect(error.reason).toStrictEqual({
          _tag: "Other",
          port: daemon.port,
          detail: "the websocket did not open, and a plain HTTP request got status 302",
        });
        expect(daemon.requested).toStrictEqual([
          "/rpc?token=an-old-token",
          "/rpc?token=an-old-token",
        ]);
        expect(elsewhere.requested).toStrictEqual([]);
      }),
  );

  it.effect(
    "reads only the status of the plain request's answer and closes the request, also when its body never ends",
    () =>
      Effect.gen(function* () {
        const server = yield* unfinishedRefusal;
        const fetch = yield* FetchHttpClient.Fetch;
        const signals: Array<AbortSignal | null | undefined> = [];
        const recording = Object.assign(
          (...request: Parameters<typeof fetch>) => {
            signals.push(request[1]?.signal);
            return fetch(...request);
          },
          { preconnect: fetch.preconnect },
        );
        const error = yield* notRunning({ port: server.port, token }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, recording),
        );
        expect(signals.map((signal) => signal?.aborted)).toStrictEqual([true]);
        expect(error.reason).toStrictEqual({
          _tag: "Other",
          port: server.port,
          detail: "the websocket did not open, and a plain HTTP request got status 503",
        });
        yield* server.released;
      }),
  );

  it.effect(
    "fails with NotRunning, NoAnswer, when the process on the port refuses the websocket and leaves the plain request unanswered for 10 s",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble({ token, version: 2, unanswered: true });
        const failing = yield* Effect.forkChild(
          notRunning({ port: daemon.port, token: "an-old-token" }),
        );
        yield* daemon.probed;
        yield* TestClock.adjust("10 seconds");
        const error = yield* Fiber.join(failing);
        expect(error.reason).toStrictEqual({
          _tag: "NoAnswer",
          port: daemon.port,
          after: Duration.seconds(10),
        });
        expect(error.message).toBe(
          `port ${daemon.port} took the connection but sent no answer within 10s, so the daemon may be frozen`,
        );
      }),
  );

  it.effect(
    "fails with NotRunning, NoAnswer, when the websocket opens and the other side sends nothing until the RPC ping times out",
    () =>
      Effect.gen(function* () {
        const server = yield* silentAfterUpgrade;
        const failing = yield* Effect.forkChild(notRunning({ port: server.port, token }));
        yield* server.opened;
        yield* TestClock.adjust("5 seconds");
        yield* server.pinged;
        yield* TestClock.adjust("5 seconds");
        const error = yield* Fiber.join(failing);
        expect(error.reason).toStrictEqual({
          _tag: "NoAnswer",
          port: server.port,
          after: Duration.seconds(10),
        });
      }),
  );

  it.effect(
    "fails with NotRunning naming only the close code, not the reason the other side gave, and sends no plain request, when the websocket closes before Initialize is answered",
    () =>
      Effect.gen(function* () {
        const server = yield* tokenEcho;
        const error = yield* notRunning({ port: server.port, token });
        expect(error.reason).toStrictEqual({
          _tag: "Other",
          port: server.port,
          detail: "the connection closed with code 1000 before the daemon answered",
        });
        expect(error.message).not.toContain(token);
        expect(yield* server.requests).toBe(1);
      }),
  );

  it.effect(
    "fails with NotRunning naming only the kind of error, not the websocket's own text, and sends no plain request, when the websocket fails after it opened and before Initialize is answered",
    () =>
      Effect.gen(function* () {
        const server = yield* badFrameAfterUpgrade;
        const error = yield* notRunning({ port: server.port, token });
        expect(error.reason).toStrictEqual({
          _tag: "Other",
          port: server.port,
          detail: "the connection failed with SocketReadError before the daemon answered",
        });
        expect(error.message).not.toContain(token);
        expect(yield* server.connections).toBe(1);
      }),
  );
});
