import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { logged } from "../../test/logged.ts";
import { type Client, nth, world } from "../../test/pico.ts";

const said = ({ linesOf }: Client, id: string) =>
  Effect.map(linesOf(id), ({ lines }) =>
    lines.map(({ level, step, attempt, text }) => [level, step, attempt, text]),
  );

const talk = [
  ["Info", null, null, "a"],
  ["Warn", "speak", 1, "b"],
  ["Info", null, null, "c"],
];

describe("what an execution logs", () => {
  it.effect(
    "is kept once in its order, with its time and its step, also when the body runs again after a sleep",
    () =>
      Effect.gen(function* () {
        const { pico, now, moveTo, untilAsleep } = yield* world();
        const from = now();
        const client = yield* pico();
        yield* client.start(nth(1), "acme/ci/talk", { name: "a" });
        yield* untilAsleep;
        const asleep = yield* said(client, nth(1));
        yield* moveTo(from + 120_000);
        yield* client.ended(nth(1));
        expect(asleep).toEqual(talk.slice(0, 2));
        expect(yield* said(client, nth(1))).toEqual(talk);
        const [a, b, c] = (yield* client.linesOf(nth(1))).lines;
        expect([a, b].map((line) => (line?.at ?? 0) - from < 60_000)).toEqual([true, true]);
        expect((c?.at ?? 0) - from).toBeGreaterThanOrEqual(120_000);
      }).pipe(Effect.scoped),
  );

  it.effect("is kept once when pico starts again during a sleep", () =>
    Effect.gen(function* () {
      const { pico, now, moveTo, untilAsleep } = yield* world();
      yield* Effect.gen(function* () {
        const client = yield* pico();
        yield* client.start(nth(1), "acme/ci/talk", { name: "a" });
        yield* untilAsleep;
      }).pipe(Effect.scoped);
      const client = yield* pico();
      yield* moveTo(now() + 60_000);
      yield* client.ended(nth(1));
      expect(yield* said(client, nth(1))).toEqual(talk);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "has the lines of parallel branches, of each attempt and of a compensation, and none of an action or of another plugin",
    () =>
      Effect.gen(function* () {
        const { pico, rows, now, moveTo, quiet } = yield* world();
        const { value: client, lines } = yield* logged(pico());
        yield* client.start(nth(1), "acme/ci/chatter", { name: "a" });
        yield* quiet;
        yield* moveTo(now() + 2000);
        yield* quiet;
        yield* moveTo(now() + 4000);
        yield* client.ended(nth(1));
        const all = yield* said(client, nth(1));
        expect(all).toEqual([
          ["Info", null, null, "tick"],
          ["Info", null, null, "tick"],
          ["Info", null, null, 'tick {"seconds":2}'],
          ["Info", null, null, 'tick {"seconds":4}'],
          ["Info", "fetch", 1, "try 1"],
          ["Info", "fetch", 2, "try 2"],
          ["Error", null, null, expect.stringMatching(/^no disk\nError: ENOSPC/u)],
          ["Info", null, null, "undone"],
        ]);
        const texts = lines.map(({ text }) => text);
        for (const line of ["try 1", "undone", "the action was called", "acme/ci is set up"])
          expect(texts).toContain(line);
        expect(yield* rows("the action was called")).toEqual({});
        expect(yield* rows("acme/ci is set up")).toEqual({});
      }).pipe(Effect.scoped),
  );

  it.effect("cuts a line after 10,000 characters and says how many are missing", () =>
    Effect.gen(function* () {
      const { pico } = yield* world();
      const { start, ended, linesOf } = yield* pico();
      const kept = (n: number, text: string) =>
        Effect.gen(function* () {
          yield* start(nth(n), "acme/ci/echo", { text });
          yield* ended(nth(n));
          return (yield* linesOf(nth(n))).lines[0]?.text;
        });
      const whole = "é".repeat(10_000);
      expect(yield* kept(1, whole)).toBe(whole);
      expect(yield* kept(2, `${whole}${"a".repeat(2345)}`)).toBe(`${whole}…2345 chars truncated…`);
      const smiles = `a${"😀".repeat(4999)}`;
      expect(yield* kept(3, `${smiles}😀`)).toBe(`${smiles}…2 chars truncated…`);
    }).pipe(Effect.scoped),
  );

  it.effect("has the lines of both runs of a step that a stop of pico cut", () =>
    Effect.gen(function* () {
      const { pico, now, moveTo, tick, untilAsleep } = yield* world();
      yield* Effect.gen(function* () {
        const { hold, start, linesOf } = yield* pico();
        yield* hold("speak");
        yield* start(nth(1), "acme/ci/talk", { name: "a" });
        yield* Effect.repeat(Effect.andThen(tick, linesOf(nth(1))), {
          until: ({ lines }) => lines.length === 2,
        });
      }).pipe(Effect.scoped);
      const client = yield* pico();
      yield* client.release("speak");
      yield* untilAsleep;
      yield* moveTo(now() + 60_000);
      yield* client.ended(nth(1));
      expect(yield* said(client, nth(1))).toEqual([talk[0], talk[1], talk[1], talk[2]]);
    }).pipe(Effect.scoped),
  );

  it.effect("has the last line before a stop of pico, also one of a fiber it left behind", () =>
    Effect.gen(function* () {
      const { pico, rows, now, quiet } = yield* world();
      yield* Effect.gen(function* () {
        const { start } = yield* pico();
        yield* quiet;
        const from = now();
        yield* start(nth(1), "acme/ci/echo", { text: "a" });
        yield* Effect.repeat(quiet, { until: () => now() > from + 1000 });
        expect(yield* rows("still here")).toEqual({});
      }).pipe(Effect.scoped);
      expect(yield* rows("still here")).toEqual({ log: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect("is read in pages after a seq", () =>
    Effect.gen(function* () {
      const { pico, now, moveTo, untilAsleep } = yield* world();
      const { start, ended, linesOf } = yield* pico();
      yield* start(nth(1), "acme/ci/talk", { name: "a" });
      yield* untilAsleep;
      yield* moveTo(now() + 60_000);
      yield* ended(nth(1));
      const first = yield* linesOf(nth(1), { limit: 2 });
      const last = yield* linesOf(nth(1), { limit: 1, after: first.lines[1]?.seq ?? 0 });
      expect(first.more).toBe(true);
      expect(first.lines.map(({ text }) => text)).toEqual(["a", "b"]);
      expect(last.more).toBe(false);
      expect(last.lines.map(({ text }) => text)).toEqual(["c"]);
      expect(yield* linesOf(nth(2))).toEqual({ lines: [], more: false });
    }).pipe(Effect.scoped),
  );
});

describe("an execution whose lines cannot be saved", () => {
  it.effect("has them by the time its end is saved", () =>
    Effect.gen(function* () {
      const { pico, sql, quiet } = yield* world();
      const { value: client, lines } = yield* logged(pico());
      for (const [name, write] of [
        ["lines", "INSERT ON log"],
        ["ends", "UPDATE ON executions"],
      ])
        yield* sql(
          `CREATE TRIGGER ${name} BEFORE ${write} BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
        );
      // Lets the second at which it tries again differ from the one at which waiting lines are saved.
      yield* quiet;
      yield* client.start(nth(1), "acme/ci/echo", { text: "a" });
      yield* Effect.repeat(quiet, {
        until: () => lines.filter(({ level }) => level === "Warn").length > 3,
      });
      yield* sql("DROP TRIGGER lines");
      yield* sql("DROP TRIGGER ends");
      yield* client.ended(nth(1));
      expect((yield* said(client, nth(1)))[0]).toEqual(talk[0]);
    }).pipe(Effect.scoped),
  );

  it.effect("ends as it would, and they are there once they can be saved", () =>
    Effect.gen(function* () {
      const { pico, sql, now, moveTo, quiet, untilAsleep } = yield* world();
      const { value: client, lines } = yield* logged(pico());
      yield* sql(
        "CREATE TRIGGER full BEFORE INSERT ON log BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      yield* client.start(nth(1), "acme/ci/talk", { name: "a" });
      yield* untilAsleep;
      yield* moveTo(now() + 60_000);
      const { status } = yield* client.ended(nth(1));
      const unsaved = yield* said(client, nth(1));
      yield* sql("DROP TRIGGER full");
      yield* moveTo(now() + 1000);
      yield* quiet;
      expect(status).toBe("succeeded");
      expect(unsaved).toEqual([]);
      expect(yield* said(client, nth(1))).toEqual(talk);
      expect(lines.map(({ level }) => level)).toContain("Warn");
    }).pipe(Effect.scoped),
  );

  it.effect("has the first 10,000 that waited, and pico's log says how many were dropped", () =>
    Effect.gen(function* () {
      const { pico, sql, query, now, moveTo, quiet } = yield* world();
      const { value: client, lines } = yield* logged(pico());
      yield* sql(
        "CREATE TRIGGER full BEFORE INSERT ON log BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      yield* client.start(nth(1), "acme/ci/flood", { lines: 10_007 });
      const { status } = yield* client.ended(nth(1));
      yield* sql("DROP TRIGGER full");
      yield* moveTo(now() + 1000);
      yield* quiet;
      yield* client.start(nth(2), "acme/ci/echo", { text: "later" });
      yield* client.ended(nth(2));
      const [kept] = yield* query(
        `SELECT count(*) AS lines, max(seq) - min(seq) AS span FROM log WHERE execution = '${nth(1)}'`,
      );
      expect(status).toBe("succeeded");
      expect(kept).toEqual({ lines: 10_000, span: 9999 });
      expect((yield* client.linesOf(nth(1), { after: 9999 })).lines[0]?.text).toBe("line 10000");
      const dropped = lines.map(({ text }) => Number(/dropped (\d+) lines/u.exec(text)?.[1] ?? 0));
      expect(dropped.reduce((sum, each) => sum + each, 0)).toBe(7);
      expect((yield* client.linesOf(nth(2))).lines[0]?.text).toBe("later");
    }).pipe(Effect.scoped),
  );

  it.effect("has no line twice when its body runs again while they cannot be read", () =>
    Effect.gen(function* () {
      const { pico, sql, now, moveTo, quiet, untilAsleep } = yield* world();
      const { value: client, lines } = yield* logged(pico());
      yield* client.start(nth(1), "acme/ci/talk", { name: "a" });
      yield* untilAsleep;
      const asleep = yield* said(client, nth(1));
      yield* sql("ALTER TABLE log RENAME TO gone");
      yield* moveTo(now() + 60_000);
      yield* Effect.repeat(quiet, { until: () => lines.some(({ level }) => level === "Warn") });
      yield* sql("ALTER TABLE gone RENAME TO log");
      yield* moveTo(now() + 1000);
      const { status } = yield* client.ended(nth(1));
      expect(asleep).toEqual(talk.slice(0, 2));
      expect(status).toBe("succeeded");
      expect(yield* said(client, nth(1))).toEqual(talk);
    }).pipe(Effect.scoped),
  );

  it.effect("has no line of pico/automation about its own database", () =>
    Effect.gen(function* () {
      const { pico, sql, now, moveTo, quiet, untilAsleep } = yield* world();
      const { value: client, lines } = yield* logged(pico());
      yield* sql(
        "CREATE TRIGGER full BEFORE INSERT ON steps BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      yield* client.start(nth(1), "acme/ci/talk", { name: "a" });
      yield* Effect.repeat(quiet, { until: () => lines.some(({ level }) => level === "Warn") });
      yield* sql("DROP TRIGGER full");
      yield* moveTo(now() + 1000);
      yield* untilAsleep;
      yield* moveTo(now() + 60_000);
      yield* client.ended(nth(1));
      expect(yield* said(client, nth(1))).toEqual(talk);
    }).pipe(Effect.scoped),
  );
});
