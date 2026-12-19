import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect, ProtocolMismatch } from "@usepico/server/client";
import { booted, connectVersionOne, rawExits, versionDouble, withProbe } from "../test/server.ts";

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
        request("1", "Initialize", { protocolVersion: 3, client: "x" }),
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
        expect(error).toMatchObject({ server: 1, client: 3 });
        expect(error.message).toBe(
          "pico/server speaks protocol version 1, and this client speaks version 3",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Initialize with protocol version 3 alone, to a client of that version and to one of another",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* booted();
        const initialize = (id: string, protocolVersion: number) =>
          request(id, "Initialize", { protocolVersion });
        const answered = (id: string) => ({
          _tag: "Exit",
          requestId: id,
          exit: { _tag: "Success", value: { protocolVersion: 3 } },
        });
        expect(yield* rawExits(endpoint, [initialize("1", 3), initialize("2", 2)])).toStrictEqual(
          expect.arrayContaining([answered("1"), answered("2")]),
        );
        yield* connect(endpoint);
      }).pipe(Effect.scoped),
  );

  it.effect("fails a client of protocol version 1 with ProtocolMismatch naming both versions", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted();
      const error = yield* Effect.flip(connectVersionOne(endpoint));
      expect(error).toBeInstanceOf(ProtocolMismatch);
      expect(error).toMatchObject({ server: 3, client: 1 });
    }).pipe(Effect.scoped),
  );
});
