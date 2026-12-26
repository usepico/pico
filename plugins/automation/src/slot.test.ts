import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import { automation } from "@usepico/automation";
import { runs } from "../test/slot-line.ts";
import { type Client, nth, type PicoOptions, world } from "../test/pico.ts";

const queued = "acme/ci/queued";
const merge = "acme/ci/merge";
const again = "acme/ci/again";

const picoWith = (options: PicoOptions = {}) =>
  Effect.flatMap(world(), ({ quiet, pico }) =>
    Effect.map(pico(options), (client) => ({
      ...client,
      quiet,
      // Starts one after another, each once the one before it has asked for its slot.
      line: (group: string, executions: ReadonlyArray<readonly [name: string, more?: object]>) =>
        Effect.forEach(
          executions.entries(),
          ([n, [name, more]]) =>
            Effect.gen(function* () {
              yield* client.hold(`work-${name}`);
              yield* client.start(nth(n + 1), queued, { name, group, ...more });
              yield* Effect.repeat(Effect.tap(client.execution(nth(n + 1)), quiet), {
                until: ({ slots }) => slots.length > 0,
              });
            }),
          { discard: true },
        ),
    })),
  );

const mostAtOnce = (lines: ReadonlyArray<string>) => {
  let now = 0;
  return Math.max(...lines.map((line) => (now += line.endsWith("starts") ? 1 : -1)));
};

describe("a slot", () => {
  it.effect("lets the next execution of its group in once the one before has left", () =>
    Effect.gen(function* () {
      const { line, release, quiet, execution, ended, did } = yield* picoWith();
      yield* line("G", [["a"], ["b"]]);
      yield* quiet;
      const [a, b] = [yield* execution(nth(1)), yield* execution(nth(2))];
      expect(a.slots).toEqual([
        { name: "turn", group: "G", priority: 0, state: "held", since: expect.any(Number) },
      ]);
      expect(b.slots).toEqual([
        { name: "turn", group: "G", priority: 0, state: "waiting", since: expect.any(Number) },
      ]);
      expect([a.status, b.status]).toEqual(["running", "running"]);
      expect(b.steps).toMatchObject([{ name: "wait for slot turn", status: "running" }]);
      expect(yield* did).toEqual(["work-a starts"]);
      yield* release("work-a");
      yield* release("work-b");
      const ends = [yield* ended(nth(1)), yield* ended(nth(2))];
      expect(ends).toMatchObject([
        { status: "succeeded", slots: [] },
        { status: "succeeded", slots: [] },
      ]);
      expect(yield* did).toEqual(runs("work-a", "work-b"));
    }).pipe(Effect.scoped),
  );

  it.effect("says since when its execution waited and since when it held it", () =>
    Effect.gen(function* () {
      const { line, release, slotted, ended } = yield* picoWith();
      yield* line("G", [["a"], ["b"]]);
      const waiting = yield* slotted(nth(2), "waiting");
      yield* release("work-a");
      const { ended: left } = yield* ended(nth(1));
      const held = yield* slotted(nth(2), "held");
      expect(waiting.slots[0]?.since).toBe(waiting.steps[0]?.started);
      expect(held.slots[0]?.since).toBeGreaterThan(waiting.slots[0]?.since ?? Infinity);
      expect(held.slots[0]?.since).toBeLessThanOrEqual(left ?? 0);
      expect(held.slots[0]?.since).toBeLessThanOrEqual(held.steps[0]?.ended ?? 0);
    }).pipe(Effect.scoped),
  );

  it.effect("lets as many in at once as the setting gives its group", () =>
    Effect.gen(function* () {
      const { line, release, until, quiet, did, ended } = yield* picoWith({ groups: { G2: 2 } });
      yield* line("G2", [["a"], ["b"], ["c"], ["d"]]);
      yield* quiet;
      expect(yield* did).toEqual(["work-a starts", "work-b starts"]);
      yield* release("work-b");
      yield* until("work-c starts");
      yield* ended(nth(2));
      yield* quiet;
      expect(yield* did).toEqual([
        "work-a starts",
        "work-b starts",
        "work-b ends",
        "work-c starts",
      ]);
      for (const name of ["a", "c", "d"]) yield* release(`work-${name}`);
      for (const n of [1, 3, 4]) yield* ended(nth(n));
      expect(mostAtOnce(yield* did)).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the highest priority first, and to equal ones in the order they asked", () =>
    Effect.gen(function* () {
      const { line, release, ended, did } = yield* picoWith();
      yield* line("G", [
        ["a", { priority: 20 }],
        ["b"],
        ["c", { priority: 10 }],
        ["d", { priority: 10 }],
        ["e", { priority: -1 }],
      ]);
      for (const name of ["a", "b", "c", "d", "e"]) yield* release(`work-${name}`);
      for (const n of [1, 2, 3, 4, 5]) yield* ended(nth(n));
      expect(yield* did).toEqual(runs("work-a", "work-c", "work-d", "work-b", "work-e"));
    }).pipe(Effect.scoped),
  );

  it.effect("does not hinder another group, also one named as a property of every object", () =>
    Effect.gen(function* () {
      const { start, hold, until, slotted } = yield* picoWith();
      for (const [n, group] of ["G", "H", "constructor"].entries()) {
        yield* hold(`work-${n}`);
        yield* start(nth(n), queued, { name: `${n}`, group });
        yield* until(`work-${n} starts`);
      }
      yield* start(nth(9), queued, { name: "next", group: "constructor" });
      yield* slotted(nth(9), "waiting");
    }).pipe(Effect.scoped),
  );

  it("takes a whole number of one or more as the setting of its group", () => {
    const settings = automation.settings;
    if (settings === undefined) throw new Error("pico/automation has no settings");
    const isTaken = (limit: number) =>
      Exit.isSuccess(Schema.decodeExit(settings)({ groups: { G: limit } }));
    expect([1, 2, 0, -1, 1.5].map(isTaken)).toEqual([true, true, false, false, false]);
  });

  it.effect("reaches each of many executions that ask while others leave", () =>
    Effect.gen(function* () {
      const { pico } = yield* world();
      // Switches between the executions often.
      const { start, ended, did } = yield* pico().pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 40),
      );
      const all = Array.from({ length: 30 }, (_, n) => n + 1);
      for (const n of all) yield* start(nth(n), queued, { name: `${n}`, group: "G" });
      for (const n of all) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect(mostAtOnce(yield* did)).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("fails its execution when its priority is not an integer", () =>
    Effect.gen(function* () {
      const { start, ended } = yield* picoWith();
      yield* start(nth(1), queued, { name: "a", group: "G", priority: 1.5 });
      const end = yield* ended(nth(1));
      expect(end).toMatchObject({ status: "failed", steps: [], slots: [] });
      expect(end.error).toContain('["priority"]');
    }).pipe(Effect.scoped),
  );
});

describe("a slot whose work does not succeed", () => {
  it.effect.each([
    { fails: "with its error", error: "not green" },
    { fails: "with a defect", error: "no disk" },
  ])("goes to the next execution when the work fails $fails", ({ fails, error }) =>
    Effect.gen(function* () {
      const { line, release, ended, did } = yield* picoWith();
      yield* line("G", [["a", { fails }], ["b"]]);
      yield* release("work-a");
      yield* release("work-b");
      expect(yield* ended(nth(1))).toMatchObject({ status: "failed", error, slots: [] });
      expect((yield* ended(nth(2))).status).toBe("succeeded");
      expect(yield* did).toEqual(runs("work-a", "work-b"));
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the next execution when the one that holds it is interrupted", () =>
    Effect.gen(function* () {
      const { line, interrupt, release, ended, did } = yield* picoWith();
      yield* line("G", [["a"], ["b"]]);
      yield* interrupt(nth(1));
      yield* release("work-b");
      expect(yield* ended(nth(1))).toMatchObject({ status: "interrupted", slots: [] });
      expect((yield* ended(nth(2))).status).toBe("succeeded");
      expect(yield* did).toEqual(["work-a starts", ...runs("work-b")]);
    }).pipe(Effect.scoped),
  );

  it.effect("passes over an execution interrupted while it waits, which does no work", () =>
    Effect.gen(function* () {
      const { line, interrupt, release, ended, did } = yield* picoWith();
      yield* line("G", [["a"], ["b"], ["c"]]);
      yield* interrupt(nth(2));
      expect(yield* ended(nth(2))).toMatchObject({ status: "interrupted", slots: [] });
      expect(yield* did).toEqual(["work-a starts"]);
      for (const name of ["a", "b", "c"]) yield* release(`work-${name}`);
      expect((yield* ended(nth(3))).status).toBe("succeeded");
      expect(yield* did).toEqual(runs("work-a", "work-c"));
    }).pipe(Effect.scoped),
  );

  it.effect("stays held until a step that the interrupt cut has cleaned up", () =>
    Effect.gen(function* () {
      const { line, hold, release, interrupt, quiet, ended, did } = yield* picoWith();
      yield* line("G", [["a"], ["b"]]);
      yield* release("work-b");
      yield* hold("cleanup-work-a");
      yield* interrupt(nth(1));
      yield* quiet;
      yield* release("cleanup-work-a");
      yield* ended(nth(2));
      expect((yield* ended(nth(1))).status).toBe("interrupted");
      expect(yield* did).toEqual(["work-a starts", "work-a is cleaned up", ...runs("work-b")]);
    }).pipe(Effect.scoped),
  );

  it.effect("stays held until a child that the interrupt stops has stopped", () =>
    Effect.gen(function* () {
      const { start, hold, release, until, interrupt, slotted, quiet, ended, childOf, did } =
        yield* picoWith();
      yield* hold("run-tests");
      yield* hold("cleanup-run-tests");
      yield* start(nth(1), merge, { name: "a", group: "G" });
      yield* until("run-tests a starts");
      yield* start(nth(2), queued, { name: "b", group: "G" });
      yield* slotted(nth(2), "waiting");
      yield* interrupt(nth(1));
      yield* quiet;
      yield* release("cleanup-run-tests");
      yield* ended(nth(2));
      expect((yield* ended(nth(1))).status).toBe("interrupted");
      expect((yield* ended(yield* childOf(nth(1)))).status).toBe("interrupted");
      expect(yield* did).toEqual([
        ...runs("push-a"),
        "run-tests a starts",
        "run-tests is cleaned up",
        ...runs("revert-a", "work-b"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["fails", "is interrupted"])(
    "stays held while the steps in it are undone, when its execution %s",
    (how) =>
      Effect.gen(function* () {
        const pico = yield* picoWith();
        const { start, hold, release, until, interrupt, execution, slotted, ended } = pico;
        yield* hold("close-a");
        yield* hold("revert-a");
        yield* start(nth(1), merge, { name: "a", group: "G", fails: "in the slot" });
        yield* slotted(nth(1), "held");
        yield* start(nth(2), queued, { name: "b", group: "G" });
        yield* until("close-a starts");
        yield* how === "fails" ? release("close-a") : interrupt(nth(1));
        yield* until("revert-a starts");
        yield* pico.quiet;
        expect((yield* execution(nth(1))).slots).toMatchObject([{ state: "held" }]);
        expect(yield* pico.did).not.toContain("work-b starts");
        yield* release("revert-a");
        yield* ended(nth(1));
        expect((yield* ended(nth(2))).status).toBe("succeeded");
        expect((yield* pico.did).slice(-4)).toEqual(runs("revert-a", "work-b"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is given back before the steps in it are undone, when its execution fails after it",
    () =>
      Effect.gen(function* () {
        const { start, hold, until, execution, slotted } = yield* picoWith();
        yield* hold("work-b");
        yield* hold("revert-a");
        yield* start(nth(1), merge, { name: "a", group: "G", fails: "after it" });
        yield* slotted(nth(1), "held");
        yield* start(nth(2), queued, { name: "b", group: "G" });
        yield* until("revert-a starts");
        yield* until("work-b starts");
        expect((yield* execution(nth(1))).slots).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("a slot in a body that runs again", () => {
  it.effect("stays held around steps, a sleep and a child, and is given back once", () =>
    Effect.gen(function* () {
      const { start, slotted, ended, did } = yield* picoWith();
      yield* start(nth(1), merge, { name: "a", group: "G" });
      yield* slotted(nth(1), "held");
      yield* start(nth(2), merge, { name: "b", group: "G" });
      yield* slotted(nth(2), "waiting");
      yield* start(nth(3), merge, { name: "c", group: "G" });
      for (const n of [1, 2, 3]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect((yield* did).filter((line) => !line.startsWith("note"))).toEqual(
        ["a", "b", "c"].flatMap((name) => [
          ...runs(`push-${name}`),
          `run-tests ${name} starts`,
          `run-tests ${name} ends`,
          ...runs(`close-${name}`),
        ]),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("is entered again at once by a retry after its work failed", () =>
    Effect.gen(function* () {
      const { start, hold, release, until, slotted, ended, did } = yield* picoWith();
      yield* hold("try-1");
      yield* start(nth(1), again, { group: "G", fails: "in the slot" });
      yield* until("try-1 starts");
      yield* start(nth(2), queued, { name: "b", group: "G" });
      yield* slotted(nth(2), "waiting");
      yield* release("try-1");
      for (const n of [1, 2]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect(yield* did).toEqual(runs("try-1", "try-2", "close", "work-b"));
    }).pipe(Effect.scoped),
  );

  it.effect("is asked for again by a retry after it was given back, and then stays held", () =>
    Effect.gen(function* () {
      const { start, hold, release, until, slotted, ended, did } = yield* picoWith();
      yield* hold("try-1");
      yield* hold("work-b");
      yield* start(nth(1), again, { group: "G", fails: "after it" });
      yield* until("try-1 starts");
      yield* start(nth(2), queued, { name: "b", group: "G" });
      yield* slotted(nth(2), "waiting");
      yield* release("try-1");
      yield* until("work-b starts");
      yield* slotted(nth(1), "waiting");
      yield* start(nth(3), queued, { name: "c", group: "G" });
      yield* slotted(nth(3), "waiting");
      yield* release("work-b");
      for (const n of [1, 2, 3]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect(yield* did).toEqual(runs("try-1", "work-b", "try-2", "close", "work-c"));
    }).pipe(Effect.scoped),
  );
});

describe("a slot that could not be saved for a moment", () => {
  it.effect.each(["INSERT", "DELETE"])("is used once it can be: %s", (write) =>
    Effect.gen(function* () {
      const { pico, sql, quiet, moveTo, now } = yield* world();
      const { start, slotted, ended, did } = yield* pico();
      yield* sql(
        `CREATE TRIGGER full BEFORE ${write} ON slots BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
      );
      yield* start(nth(1), queued, { name: "a", group: "G" });
      if (write === "DELETE") yield* slotted(nth(1), "held");
      yield* start(nth(2), queued, { name: "b", group: "G" });
      yield* quiet;
      yield* moveTo(now() + 60_000);
      yield* quiet;
      yield* sql("DROP TRIGGER full");
      for (const n of [1, 2]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect(mostAtOnce(yield* did)).toBe(1);
    }).pipe(Effect.scoped),
  );
});

describe("a slot after pico starts again", () => {
  it.effect("is one of as many as the setting now gives its group, and none is taken away", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, slotted } = yield* pico({ groups: { G2: 2 } });
        for (const [n, name] of ["a", "b", "c", "d"].entries()) {
          yield* hold(`work-${name}`);
          yield* start(nth(n + 1), queued, { name, group: "G2" });
          yield* slotted(nth(n + 1), n < 2 ? "held" : "waiting");
        }
      }).pipe(Effect.scoped);
      const statesOf = (client: Client) =>
        Effect.forEach([1, 2, 3, 4], (n) =>
          Effect.map(client.execution(nth(n)), ({ slots }) => slots[0]?.state),
        );
      yield* Effect.gen(function* () {
        const lowered = yield* pico();
        yield* quiet;
        expect(yield* statesOf(lowered)).toEqual(["held", "held", "waiting", "waiting"]);
        yield* lowered.release("work-a");
        yield* lowered.ended(nth(1));
        yield* quiet;
        expect(yield* statesOf(lowered)).toEqual([undefined, "held", "waiting", "waiting"]);
      }).pipe(Effect.scoped);
      const raised = yield* pico({ groups: { G2: 3 } });
      yield* raised.slotted(nth(4), "held");
      expect(yield* statesOf(raised)).toEqual([undefined, "held", "held", "held"]);
    }).pipe(Effect.scoped),
  );

  it.effect("is waited for in the group its body names now", () =>
    Effect.gen(function* () {
      const { pico } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, slotted } = yield* pico();
        yield* hold("work-a");
        yield* start(nth(1), "acme/tests/queued", { name: "a", group: "G" });
        yield* slotted(nth(1), "held");
        yield* start(nth(2), queued, { name: "b", group: "G" });
        yield* slotted(nth(2), "waiting");
      }).pipe(Effect.scoped);
      const { ended, execution } = yield* pico({ group: "H" });
      expect((yield* ended(nth(2))).status).toBe("succeeded");
      expect((yield* execution(nth(1))).slots).toMatchObject([{ state: "held" }]);
    }).pipe(Effect.scoped),
  );
});

describe("a slot whose plugin is off", () => {
  it.effect("stays held, also when its execution is interrupted, until the plugin is back", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      yield* Effect.gen(function* () {
        const { start, hold, slotted } = yield* pico();
        yield* hold("work-a");
        yield* start(nth(1), queued, { name: "a", group: "G" });
        yield* slotted(nth(1), "held");
        yield* start(nth(2), "acme/tests/queued", { name: "b", group: "G" });
        yield* slotted(nth(2), "waiting");
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const { interrupt, execution, did } = yield* pico({ off: ["ci"] });
        yield* quiet;
        expect(yield* interrupt(nth(1))).toEqual({ _tag: "Interrupting" });
        yield* quiet;
        expect(yield* execution(nth(1))).toMatchObject({
          status: "running",
          slots: [{ name: "turn", group: "G", state: "held" }],
        });
        expect((yield* execution(nth(2))).slots).toMatchObject([{ state: "waiting" }]);
        expect(yield* did).toEqual(["work-a starts"]);
      }).pipe(Effect.scoped);
      const { ended, did } = yield* pico();
      expect((yield* ended(nth(1))).status).toBe("interrupted");
      expect((yield* ended(nth(2))).status).toBe("succeeded");
      expect(yield* did).toEqual(["work-a starts", ...runs("work-b")]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes to others while its execution waits, which keeps its place in the line", () =>
    Effect.gen(function* () {
      const { quiet, pico } = yield* world();
      const tests = "acme/tests/queued";
      const line = { a: tests, b: queued, c: tests, d: tests };
      yield* Effect.gen(function* () {
        const { start, hold, slotted } = yield* pico();
        for (const [n, [name, automation]] of Object.entries(line).entries()) {
          yield* hold(`work-${name}`);
          yield* start(nth(n + 1), automation, { name, group: "G" });
          yield* slotted(nth(n + 1), n === 0 ? "held" : "waiting");
        }
      }).pipe(Effect.scoped);
      yield* Effect.gen(function* () {
        const { release, until, execution } = yield* pico({ off: ["ci"] });
        yield* release("work-a");
        yield* until("work-c starts");
        yield* quiet;
        expect((yield* execution(nth(2))).slots).toMatchObject([{ state: "waiting" }]);
      }).pipe(Effect.scoped);
      const { release, ended, did } = yield* pico();
      for (const name of ["b", "c", "d"]) yield* release(`work-${name}`);
      for (const n of [2, 3, 4]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      expect((yield* did).filter((line) => line.endsWith("ends"))).toEqual(
        ["a", "c", "b", "d"].map((name) => `work-${name} ends`),
      );
    }).pipe(Effect.scoped),
  );
});
