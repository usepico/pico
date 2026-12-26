import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { nth, type PicoOptions, world } from "../test/pico.ts";

const withErrors = (options: PicoOptions) =>
  Effect.gen(function* () {
    const errors: Array<string> = [];
    const logger = Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Error") errors.push(String(Array.isArray(message) ? message[0] : message));
    });
    const { pico } = yield* world();
    const client = yield* Effect.provide(pico(options), Logger.layer([logger]));
    return { ...client, errors };
  });

describe("a refused registration", () => {
  it.effect(
    "whose cron expression does not parse or never comes due is logged by name, and the other automations run",
    () =>
      Effect.forEach(["0 25 * * *", "0 3 30 2 *"], (expression) =>
        Effect.gen(function* () {
          const { start, ended, errors } = yield* withErrors({
            crons: [{ expression, payload: () => ({ repo: "pico" }) }],
          });
          const refused = yield* start(nth(1), "acme/ci/check", { repo: "pico" });
          yield* start(nth(2), "acme/tests/run", { sha: "a" });
          expect(refused).toEqual({ _tag: "NoAutomation" });
          expect((yield* ended(nth(2))).status).toBe("succeeded");
          expect(errors).toEqual([expect.stringContaining("acme/ci/check")]);
          expect(errors[0]).toContain(expression);
        }).pipe(Effect.scoped),
      ),
  );

  it.effect("whose workflow is none is dropped, and the other automations run", () =>
    Effect.gen(function* () {
      const { start, ended } = yield* withErrors({
        odd: { workflow: { _tag: "acme/odd/x" }, run: () => Effect.void, crons: [] },
      });
      const refused = yield* start(nth(1), "acme/odd/x", {});
      yield* start(nth(2), "acme/ci/check", { repo: "pico" });
      expect(refused).toEqual({ _tag: "NoAutomation" });
      expect((yield* ended(nth(2))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect("of a name that is taken is logged by name, and the first one runs", () =>
    Effect.gen(function* () {
      const { start, ended, errors } = yield* withErrors({ twice: true });
      yield* start(nth(1), "acme/ci/check", { repo: "pico" });
      expect((yield* ended(nth(1))).status).toBe("succeeded");
      expect(errors).toEqual([expect.stringContaining("acme/ci/check")]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/automation", () => {
  it.effect("waits for no time when no automation is registered", () =>
    Effect.gen(function* () {
      const sleepingWith = (options: PicoOptions) =>
        Effect.gen(function* () {
          const { pico, quiet, sleeping } = yield* world();
          yield* pico(options);
          yield* quiet;
          return sleeping();
        }).pipe(Effect.scoped);
      expect(yield* sleepingWith({ off: ["ci", "tests"] })).toBe(0);
      expect(yield* sleepingWith({})).toBeGreaterThan(0);
    }),
  );
});
