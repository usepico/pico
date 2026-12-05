import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect, NotRunning, ProtocolMismatch } from "@pico/protocol";
import { daemonDouble } from "../test/daemon-double.ts";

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
});
