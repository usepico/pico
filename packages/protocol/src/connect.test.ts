import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect, NotRunning, ProtocolMismatch } from "@pico/protocol";
import { daemonDouble } from "../test/daemon-double.ts";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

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

  it.effect("fails with NotRunning when the daemon refuses the token", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble({ token, version: 2 });
      const error = yield* Effect.flip(
        Effect.asVoid(connect({ port: daemon.port, token: "an-old-token" })),
      );
      expect(error).toBeInstanceOf(NotRunning);
      expect(error.message).not.toContain("an-old-token");
    }),
  );
});
