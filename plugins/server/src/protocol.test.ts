import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { connect, ProtocolMismatch } from "@usepico/server/client";
import {
  appendsRoots,
  booted,
  connectVersionOne,
  rawExits,
  versionDouble,
  withProbe,
} from "../test/server.ts";

const request = (id: string, tag: string, payload: Record<string, unknown>) => ({
  _tag: "Request",
  id,
  tag,
  payload,
  headers: [],
});

const excess = (id: string, key: string) => ({
  _tag: "Exit",
  requestId: id,
  exit: {
    _tag: "Failure",
    cause: [{ _tag: "Die", defect: `Expected no excess property\n  at ["${key}"]` }],
  },
});

describe("pico/server protocol", () => {
  it.effect("refuses a request whose payload has a key the protocol does not define", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* withProbe;
      const echo = { action: "test/probe/echo", input: { text: "x" } };
      const answers = yield* rawExits(endpoint, [
        request("1", "Initialize", { protocolVersion: 2, client: "x" }),
        request("2", "Call", { ...echo, session: "s" }),
        request("3", "Subscribe", {
          action: "test/probe/feed",
          input: { name: "x" },
          under: 1,
        }),
        request("4", "Call", echo),
      ]);
      expect(answers).toStrictEqual(
        expect.arrayContaining([
          excess("1", "client"),
          excess("2", "session"),
          excess("3", "under"),
          {
            _tag: "Exit",
            requestId: "4",
            exit: {
              _tag: "Success",
              value: { _tag: "Success", output: { text: "x" } },
            },
          },
        ]),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails connect with ProtocolMismatch naming both versions when the server speaks another",
    () =>
      Effect.gen(function* () {
        const double = yield* versionDouble(1);
        const error = yield* Effect.flip(connect(double));
        expect(error).toBeInstanceOf(ProtocolMismatch);
        expect(error).toMatchObject({ server: 1, client: 2 });
        expect(error.message).toBe(
          "pico/server speaks protocol version 1, and this client speaks version 2",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("answers a client of another protocol version with its own version alone", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted([
        appendsRoots("acme/uiroot", [{ action: "acme/uiroot/root", input: {} }]),
      ]);
      expect(
        yield* rawExits(endpoint, [
          {
            _tag: "Request",
            id: "1",
            tag: "Initialize",
            payload: { protocolVersion: 1 },
            headers: [],
          },
        ]),
      ).toStrictEqual([
        {
          _tag: "Exit",
          requestId: "1",
          exit: { _tag: "Success", value: { protocolVersion: 2 } },
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("fails a client of protocol version 1 with ProtocolMismatch naming both versions", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted([
        appendsRoots("acme/uiroot", [{ action: "acme/uiroot/root", input: {} }]),
      ]);
      const error = yield* Effect.flip(connectVersionOne(endpoint));
      expect(error).toBeInstanceOf(ProtocolMismatch);
      expect(error).toMatchObject({ server: 2, client: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect("dies when a server of its protocol version answers Initialize without roots", () =>
    Effect.gen(function* () {
      const double = yield* versionDouble(2);
      const exit = yield* Effect.exit(connect(double));
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(
        "pico/server answered Initialize with protocol version 2 but no roots",
      );
    }).pipe(Effect.scoped),
  );
});
