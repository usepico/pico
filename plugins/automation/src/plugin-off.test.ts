import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { nth, world } from "../test/pico.ts";

describe("while the plugin of an automation is off", () => {
  it.effect(
    "its executions stay running, for longer than Effect waits for a workflow, and go on when it is back",
    () =>
      Effect.gen(function* () {
        const { now, moveTo, quiet, pico } = yield* world();
        yield* Effect.gen(function* () {
          const { start, hold, until } = yield* pico();
          for (const step of ["lint", "announce", "run-tests"]) yield* hold(step);
          yield* start(nth(1), "acme/ci/beside", { name: "cut" });
          yield* start(nth(2), "acme/ci/nap", { seconds: 60 });
          yield* start(nth(3), "acme/ci/check", { repo: "child" });
          yield* start(nth(4), "acme/ci/release", { name: "v1" });
          yield* until("lint starts");
          yield* until("lie-down ends");
          yield* until("run-tests head-of-child starts");
          yield* until("announce starts");
        }).pipe(Effect.scoped);
        yield* Effect.gen(function* () {
          const { start, release, interrupt, execution, ended, childOf } = yield* pico({
            off: ["ci"],
          });
          const asked = yield* interrupt(nth(4));
          yield* release("run-tests");
          yield* ended(yield* childOf(nth(3)));
          for (let minutes = 0; minutes < 6; minutes += 2) {
            yield* moveTo(now() + 120_000);
            yield* quiet;
          }
          const open = yield* Effect.forEach([1, 2, 3, 4], (n) => execution(nth(n)));
          expect(asked).toEqual({ _tag: "Interrupting" });
          expect(open.map(({ status }) => status)).toEqual(Array(4).fill("running"));
          expect(yield* start(nth(5), "acme/ci/nap", { seconds: 0 })).toEqual({
            _tag: "NoAutomation",
          });
        }).pipe(Effect.scoped);
        const { release, ended, did } = yield* pico();
        yield* release("lint");
        const ends = yield* Effect.forEach([1, 2, 3, 4], (n) => ended(nth(n)));
        expect(ends.map(({ status }) => status)).toEqual([
          "succeeded",
          "succeeded",
          "succeeded",
          "interrupted",
        ]);
        const lines = yield* did;
        expect(lines).toEqual(expect.arrayContaining(["unpublish ends", "untag ends"]));
        expect(lines.filter((line) => line === "head child for acme/ci")).toHaveLength(1);
        expect(lines.filter((line) => line === "lie-down starts")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
