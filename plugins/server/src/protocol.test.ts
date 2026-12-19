import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { rawExits, withProbe } from "../test/server.ts";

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
        request("1", "Call", { ...echo, session: "s" }),
        request("2", "Subscribe", {
          action: "test/probe/feed",
          input: { name: "x" },
          under: 1,
        }),
        request("3", "Call", echo),
      ]);
      expect(answers).toStrictEqual(
        expect.arrayContaining([
          excess("1", "session"),
          excess("2", "under"),
          {
            _tag: "Exit",
            requestId: "3",
            exit: {
              _tag: "Success",
              value: { _tag: "Success", output: { text: "x" } },
            },
          },
        ]),
      );
    }).pipe(Effect.scoped),
  );
});
