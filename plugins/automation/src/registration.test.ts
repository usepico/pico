import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Workflow from "effect/workflow/Workflow";
import { logged } from "../test/logged.ts";
import { nth, type PicoOptions, world } from "../test/pico.ts";

const withErrors = (options: PicoOptions) =>
  Effect.gen(function* () {
    const { pico } = yield* world();
    const { value, lines } = yield* logged(pico(options));
    const errors = lines.filter(({ level }) => level === "Error").map(({ text }) => text);
    return { ...value, errors };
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
        odd: {
          workflow: { _tag: "acme/odd/x", payloadSchema: null },
          run: () => Effect.void,
          description: "For a test.",
          crons: [],
        },
      });
      const refused = yield* start(nth(1), "acme/odd/x", {});
      yield* start(nth(2), "acme/ci/check", { repo: "pico" });
      expect(refused).toEqual({ _tag: "NoAutomation" });
      expect((yield* ended(nth(2))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect("without a description is dropped, and the other automations are listed", () =>
    Effect.gen(function* () {
      const bare = Workflow.make("acme/odd/bare", { payload: {}, idempotencyKey: () => "" });
      const { automations } = yield* withErrors({
        odd: { workflow: bare, run: () => Effect.void, crons: [] },
      });
      const names = (yield* automations).map(({ name }) => name);
      expect(names).toContain("acme/ci/check");
      expect(names).not.toContain("acme/odd/bare");
    }).pipe(Effect.scoped),
  );

  it.effect("of a name that is taken is logged by name, and the first one runs", () =>
    Effect.gen(function* () {
      const { start, ended, errors } = yield* withErrors({ twice: true });
      yield* start(nth(1), "acme/ci/check", { repo: "pico" });
      yield* start(nth(2), "acme/tests/run", { sha: "a" });
      expect((yield* ended(nth(1))).status).toBe("succeeded");
      expect((yield* ended(nth(2))).status).toBe("succeeded");
      expect(errors).toEqual([expect.stringContaining("acme/ci/check")]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/automation", () => {
  it.effect("starts whatever the environment says of a port", () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubEnv("PORT", "tcp://10.0.0.1:80")),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      const { pico } = yield* world();
      const { start, ended } = yield* pico();
      yield* start(nth(1), "acme/tests/run", { sha: "a" });
      expect((yield* ended(nth(1))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect("starts without the handlers that never answer, however long they take together", () =>
    Effect.gen(function* () {
      const { pico, quiet } = yield* world();
      const { start, ended } = yield* Effect.raceFirst(pico({ stuck: 2 }), Effect.forever(quiet));
      yield* start(nth(1), "acme/ci/check", { repo: "pico" });
      expect((yield* ended(nth(1))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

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
