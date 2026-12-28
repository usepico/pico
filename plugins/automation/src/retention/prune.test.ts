import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { type Client, nth, pruned, world } from "../../test/pico.ts";

const minute = 60_000;
const day = 1440 * minute;

type World = Effect.Success<ReturnType<typeof world>>;

const sleepFor = ({ moveTo, now, quiet }: World, millis: number) =>
  Effect.andThen(
    Effect.suspend(() => moveTo(now() + millis)),
    quiet,
  );

const during = <A>(its: World, use: (client: Client) => Effect.Effect<A>) =>
  Effect.scoped(Effect.flatMap(its.pico(), use));

const runs = (id: string) => (client: Client) =>
  Effect.tap(client.start(id, "acme/ci/hurry", { days: 1 }), client.ended(id));

describe("pico/automation/prune", () => {
  it.effect(
    "deletes what ended more than the days ago, answers how many, and refuses days that are not a whole number above 0",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const client = yield* its.pico();
        yield* client.start(nth(1), "acme/ci/hurry", { days: 1 });
        yield* client.ended(nth(1));
        yield* sleepFor(its, 1.5 * day);
        yield* client.start(nth(2), "acme/ci/hurry", { days: 1 });
        yield* client.ended(nth(2));
        yield* sleepFor(its, 89 * day);
        const refused = [];
        for (const days of [0, -1, 1.5])
          refused.push((yield* client.call("pico/automation/prune", { olderThanDays: days }))._tag);
        const ids = Effect.map(client.list({}), (all) => all.map(({ id }) => id).toSorted());
        const kept = yield* ids;
        const deleted = yield* pruned(its, client, 90);
        expect({ refused, kept, deleted, left: yield* ids }).toEqual({
          refused: ["Failure", "Failure", "Failure"],
          kept: [nth(1), nth(2)],
          deleted: 1,
          left: [nth(2)],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers 0 at once when nothing is old enough", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const client = yield* its.pico();
      yield* client.start(nth(1), "acme/ci/hurry", { days: 1 });
      yield* client.ended(nth(1));
      expect(yield* client.call("pico/automation/prune", { olderThanDays: 90 })).toMatchObject({
        _tag: "Success",
        output: { deleted: 0 },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "deletes nothing before half a minute has passed, and starts the wait again when the clock ran ahead of its timer",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, runs(nth(1)));
        yield* its.moveTo(its.now() + 95 * day);
        const client = yield* its.pico();
        yield* its.quiet;
        const pruning = yield* Effect.forkChild(
          client.call("pico/automation/prune", { olderThanDays: 90 }),
        );
        const there = () => Effect.map(client.found(nth(1)), (found) => found !== null);
        yield* its.quiet;
        yield* its.moveTo(its.now() + 29_000);
        yield* its.quiet;
        const early = yield* there();
        yield* its.moveTo(its.now() + 3_600_000);
        yield* its.quiet;
        const afterSleep = yield* there();
        yield* its.moveTo(its.now() + 30_000);
        const outcome = yield* Fiber.join(pruning);
        expect([early, afterSleep, yield* there(), outcome]).toMatchObject([
          true,
          true,
          false,
          { _tag: "Success", output: { deleted: 1 } },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers 0 and deletes nothing while no plugin that is on registers an automation",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, runs(nth(1)));
        yield* its.moveTo(its.now() + 95 * day);
        const client = yield* its.pico({ off: ["tests", "ci"] });
        expect(yield* client.call("pico/automation/prune", { olderThanDays: 90 })).toMatchObject({
          _tag: "Success",
          output: { deleted: 0 },
        });
        expect(yield* its.query("SELECT id FROM executions")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
