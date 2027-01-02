import { describe, expect, it } from "@effect/vitest";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Effect from "effect/Effect";
import { rollbackMessage } from "./rollback.ts";

const record = JSON.stringify({
  version: "v2",
  rolledBackTo: "v1",
  at: "2027-01-01T00:00:00.000Z",
  failures: [
    {
      restricted: false,
      at: "2027-01-01T00:00:00.000Z",
      ended: "exited with code 79 before it was ready",
      code: 79,
      problems: ["tool x is in both a and b"],
    },
    {
      restricted: true,
      at: "2027-01-01T00:00:01.000Z",
      ended: "exited with code 1 before it was ready",
      code: 1,
      lines: ["TypeError: y"],
    },
  ],
});

const message = (text: string) =>
  rollbackMessage("/h", text, "/h/logs/launcher.log").pipe(Effect.provide(BunPath.layer));

describe("the text of a rollback", () => {
  it.effect("names the version, what it rolled back to, each start with its problems or last lines, and where the record is", () =>
    Effect.gen(function* () {
      expect(yield* message(record)).toBe(
        [
          "usepico: v2 did not start and was rolled back to v1. Its starts, oldest first:",
          "- Normal start 1 exited with code 79 before it was ready:",
          "  - tool x is in both a and b",
          "- Restricted start 2 exited with code 1 before it was ready:",
          "  | TypeError: y",
          "The record is /h/state/rolled-back.json. The output of pico-launcher is in /h/logs/launcher.log.",
        ].join("\n"),
      );
    }),
  );

  it.effect("says the record does not read when it is not one", () =>
    Effect.gen(function* () {
      expect(yield* message("{}")).toBe(
        "usepico: a version was rolled back, but its record state/rolled-back.json does not read as one",
      );
    }),
  );
});
