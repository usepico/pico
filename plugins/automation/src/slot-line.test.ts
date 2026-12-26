import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { picoWith, runs } from "../test/slot-line.ts";
import { nth, world } from "../test/pico.ts";

const queued = "acme/ci/queued";
const late = "acme/ci/late";
const either = "acme/ci/either";

describe("the line for a slot", () => {
  it.effect(
    "is left by an interrupted execution while it still undoes the steps before its wait",
    () =>
      Effect.gen(function* () {
        const { line, start, hold, slotted, until, interrupt, release, execution, ended } =
          yield* picoWith();
        yield* line("G", [["a"]]);
        yield* hold("undo-b");
        yield* start(nth(2), late, { name: "b", group: "G", undoes: "in none" });
        yield* slotted(nth(2), "waiting");
        yield* start(nth(3), queued, { name: "c", group: "G" });
        yield* slotted(nth(3), "waiting");
        yield* interrupt(nth(2));
        yield* until("undo-b starts");
        expect((yield* execution(nth(2))).slots).toEqual([]);
        yield* release("work-a");
        expect((yield* ended(nth(3))).status).toBe("succeeded");
        expect((yield* execution(nth(2))).status).toBe("running");
        yield* release("undo-b");
        expect((yield* ended(nth(2))).status).toBe("interrupted");
      }).pipe(Effect.scoped),
  );

  it.effect("is joined at its end by a compensation of an interrupted execution", () =>
    Effect.gen(function* () {
      const { line, start, slotted, until, interrupt, release, quiet, ended, did } =
        yield* picoWith();
      yield* line("G", [["a"]]);
      yield* start(nth(2), late, { name: "b", group: "G", undoes: "in a slot" });
      yield* slotted(nth(2), "waiting");
      yield* start(nth(3), queued, { name: "c", group: "G" });
      yield* slotted(nth(3), "waiting");
      yield* interrupt(nth(2));
      yield* quiet;
      yield* start(nth(4), queued, { name: "d", group: "G" });
      yield* slotted(nth(4), "waiting");
      yield* release("work-a");
      yield* until("work-d ends");
      for (const n of [2, 4]) yield* ended(nth(n));
      expect((yield* did).filter((line) => !line.startsWith("prepare"))).toEqual(
        runs("work-a", "work-c", "undo-b", "work-d"),
      );
    }).pipe(Effect.scoped),
  );

  it.effect.each(["a step", "a sleep"])(
    "is left by a wait that loses to %s while the body goes on",
    (beside) =>
      Effect.gen(function* () {
        const { line, start, hold, slotted, until, release, execution, ended, did } =
          yield* picoWith();
        yield* line("G", [["a"]]);
        yield* hold("note-b");
        yield* start(nth(2), either, { name: "b", group: "G", beside, awaits: "the first" });
        yield* until("note-b starts");
        expect((yield* execution(nth(2))).slots).toEqual([]);
        yield* start(nth(3), queued, { name: "c", group: "G" });
        yield* slotted(nth(3), "waiting");
        yield* release("work-a");
        yield* ended(nth(3));
        yield* release("note-b");
        expect((yield* ended(nth(2))).status).toBe("succeeded");
        expect(yield* did).not.toContain("work-b starts");
      }).pipe(Effect.scoped),
  );

  it.effect("does not take back a slot from a wait that loses after it was given one", () =>
    Effect.gen(function* () {
      const { line, start, hold, until, slotted, release, quiet, execution, ended, sql } =
        yield* picoWith();
      yield* line("G", [["a"]]);
      yield* hold("other-b");
      yield* hold("note-b");
      yield* start(nth(2), either, {
        name: "b",
        group: "G",
        beside: "a step",
        awaits: "the first",
      });
      yield* until("other-b starts");
      yield* slotted(nth(2), "waiting");
      yield* start(nth(3), queued, { name: "c", group: "G" });
      yield* slotted(nth(3), "waiting");
      // Its body does not go on yet: the end of the wait cannot be saved.
      yield* sql(
        `CREATE TRIGGER full BEFORE UPDATE ON steps
         WHEN NEW.execution = '${nth(2)}' AND NEW.name = 'wait for slot turn' AND NEW.status = 'succeeded'
         BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
      );
      yield* release("work-a");
      yield* slotted(nth(2), "held");
      yield* quiet;
      yield* release("other-b");
      yield* until("note-b starts");
      yield* quiet;
      expect((yield* execution(nth(3))).slots).toMatchObject([{ state: "waiting" }]);
      yield* release("note-b");
      for (const n of [2, 3]) expect((yield* ended(nth(n))).status).toBe("succeeded");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the place of a body that the end of a sleep starts again", () =>
    Effect.gen(function* () {
      const { line, start, slotted, quiet, moveTo, now, release, ended, did } = yield* picoWith();
      yield* line("G", [["a"]]);
      yield* start(nth(2), either, { name: "b", group: "G", beside: "a sleep", awaits: "both" });
      yield* slotted(nth(2), "waiting");
      yield* start(nth(3), queued, { name: "c", group: "G" });
      yield* slotted(nth(3), "waiting");
      yield* moveTo(now() + 60_000);
      yield* quiet;
      yield* release("work-a");
      for (const n of [2, 3]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect((yield* did).filter((line) => line.startsWith("work"))).toEqual(
        runs("work-a", "work-b", "work-c"),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("is left by an execution interrupted while its plugin was off, once it is back", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, slotted } = yield* pico();
        yield* hold("work-a");
        yield* hold("undo-b");
        yield* start(nth(1), "acme/tests/queued", { name: "a", group: "G" });
        yield* slotted(nth(1), "held");
        yield* start(nth(2), late, { name: "b", group: "G", undoes: "in none" });
        yield* slotted(nth(2), "waiting");
        yield* start(nth(3), queued, { name: "c", group: "G" });
        yield* slotted(nth(3), "waiting");
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const { interrupt, release, ended } = yield* pico({ off: ["ci"] });
        yield* interrupt(nth(2));
        yield* release("work-a");
        yield* ended(nth(1));
        yield* quiet;
      }).pipe(Effect.scoped);
      const { release, execution, ended } = yield* pico();
      expect((yield* ended(nth(3))).status).toBe("succeeded");
      expect(yield* execution(nth(2))).toMatchObject({ status: "running", slots: [] });
      yield* release("undo-b");
      expect((yield* ended(nth(2))).status).toBe("interrupted");
    }).pipe(Effect.scoped),
  );
});
