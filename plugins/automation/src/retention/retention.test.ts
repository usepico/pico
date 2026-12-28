import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { logged } from "../../test/logged.ts";
import { always } from "../../test/acme.ts";
import { type Client, idAt, nth, type PicoOptions, pruned, prunedOutcome, world } from "../../test/pico.ts";

const minute = 60_000;
const day = 1440 * minute;

type World = Effect.Success<ReturnType<typeof world>>;

const sleepFor = ({ moveTo, now, quiet }: World, millis: number) =>
  Effect.andThen(
    Effect.suspend(() => moveTo(now() + millis)),
    quiet,
  );

// Deletes what ended more than days ago, which takes the half minute that prune waits first.
const sweep = (its: World, client: Client, days = 90) => pruned(its, client, days);

const swept = (its: World, { days, ...options }: PicoOptions & { readonly days?: number } = {}) =>
  Effect.tap(its.pico(options), (client) => Effect.andThen(its.quiet, sweep(its, client, days)));

const during = <A>(its: World, use: (client: Client) => Effect.Effect<A>) =>
  Effect.scoped(Effect.flatMap(its.pico(), use));

const runs = (id: string) => (client: Client) =>
  Effect.tap(client.start(id, "acme/ci/hurry", { days: 1 }), client.ended(id));

// Moves the clock on until the execution has ended, however late it went to sleep.
const sleepsOut = (its: World, { execution }: Client, id: string) =>
  Effect.repeat(sleepFor(its, minute), {
    until: () => Effect.map(execution(id), ({ ended }) => ended !== null),
  });

const count = (lines: ReadonlyArray<string>, line: string) =>
  lines.filter((each) => each === line).length;

// What Effect keeps for an execution that pico/automation has no record of.
const strays = (its: World) =>
  its.query(`
    SELECT tag FROM cluster_messages WHERE entity_id NOT IN (SELECT id FROM executions)
    UNION ALL
    SELECT 'reply' FROM cluster_replies WHERE request_id NOT IN (SELECT id FROM cluster_messages)
  `);

// Makes what Effect sent under these tags undelivered, as after a crash. Answers the tags it found.
const loses = (its: World, ...tags: ReadonlyArray<"resume" | "deferred">) =>
  Effect.gen(function* () {
    const lost = `tag IN (${tags.map((tag) => `'${tag}'`).join()}) AND payload NOT LIKE '%DurableClock%'`;
    const found = yield* its.query(
      `SELECT DISTINCT tag FROM cluster_messages WHERE ${lost} ORDER BY tag`,
    );
    yield* its.sql(`
      DELETE FROM cluster_replies
      WHERE request_id IN (SELECT id FROM cluster_messages WHERE ${lost})
    `);
    yield* its.sql(`
      UPDATE cluster_messages SET processed = 0, last_reply_id = NULL, last_read = NULL WHERE ${lost}
    `);
    return found.map(({ tag }) => tag);
  });

describe("an execution", () => {
  it.effect(
    "is deleted once it ended longer ago than the retention, with all that is kept of it",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, ({ start, ended }) =>
          Effect.gen(function* () {
            for (const n of [1, 2]) {
              yield* start(nth(n), "acme/ci/talk", { name: `${n}` });
              yield* its.quiet;
              yield* sleepFor(its, 2 * minute);
              yield* ended(nth(n));
            }
          }),
        );
        const before = yield* its.rows(nth(1));
        yield* its.moveTo(its.now() + 90 * day - 2 * minute);
        const { found, list, linesOf, start } = yield* swept(its);
        expect(Object.keys(before).toSorted()).toEqual([
          "cluster_messages",
          "cluster_replies",
          "executions",
          "log",
          "steps",
        ]);
        expect(yield* its.rows(nth(1))).toEqual({});
        expect(yield* found(nth(1))).toBeNull();
        expect((yield* list({})).map(({ id }) => id)).toEqual([nth(2)]);
        expect((yield* found(nth(2)))?.steps).toHaveLength(1);
        expect((yield* linesOf(nth(2))).lines).toHaveLength(3);
        expect(yield* its.rows(nth(2))).toEqual(before);
        expect(yield* strays(its)).toEqual([]);
        expect(yield* start(nth(2), "acme/ci/talk", { name: "2" })).toEqual({ _tag: "Duplicate" });
      }).pipe(Effect.scoped),
  );

  it.effect("is deleted by the number of days a call gives, and by no other", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const client = yield* its.pico();
      yield* client.start(nth(1), "acme/ci/hurry", { days: 1 });
      yield* client.ended(nth(1));
      const there: Array<boolean> = [];
      for (let days = 0; days < 3; days++) {
        yield* sweep(its, client, 2);
        there.push((yield* client.found(nth(1))) !== null);
        yield* sleepFor(its, day);
      }
      expect(there).toEqual([true, true, false]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stays while it is open, however old, also when its plugin is off, and ends as it should",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, ({ start, hold, until }) =>
          Effect.gen(function* () {
            yield* hold("run-tests");
            yield* start(nth(1), "acme/ci/linger", { sha: "a", days: 0 });
            yield* start(nth(2), "acme/ci/nap", { seconds: 100 * 86_400 });
            yield* start(nth(3), "acme/ci/merge", { name: "x", group: "G" });
            yield* until("lie-down ends");
            yield* until("run-tests a starts");
          }),
        );
        yield* its.moveTo(its.now() + 95 * day);
        yield* Effect.scoped(swept(its, { off: ["ci"] }));
        const { ended, release } = yield* swept(its);
        yield* release("run-tests");
        yield* sleepFor(its, 5 * day);
        for (const n of [1, 2, 3]) expect((yield* ended(nth(n))).status).toBe("succeeded");
      }).pipe(Effect.scoped),
  );
});

describe("a run that deletes old executions", () => {
  it.effect("fails with one whole that it could not delete, and deletes it in a later call", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* during(its, ({ start, ended }) =>
        Effect.andThen(start(nth(1), "acme/ci/hurry", { days: 1 }), ended(nth(1))),
      );
      const before = yield* its.rows(nth(1));
      yield* its.sql(
        "CREATE TRIGGER full BEFORE DELETE ON cluster_messages BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      yield* its.moveTo(its.now() + 95 * day);
      const client = yield* its.pico();
      yield* its.quiet;
      const { value: failed, lines } = yield* logged(prunedOutcome(its, client, 90));
      const after = yield* its.rows(nth(1));
      yield* its.sql("DROP TRIGGER full");
      const deleted = yield* pruned(its, client, 90);
      expect(failed).toMatchObject({ _tag: "Failure", code: "failed" });
      expect(lines.filter(({ level }) => level === "Error")).toHaveLength(1);
      expect(after).toEqual(before);
      expect(deleted).toBe(1);
      expect(yield* client.found(nth(1))).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("spares a child that an execution begins to use meanwhile", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const old = Array.from({ length: 40 }, (_, n) => n + 1);
      yield* during(its, ({ start, ended }) =>
        Effect.forEach(old, (n) =>
          Effect.andThen(start(nth(n), "acme/tests/run", { sha: "x" }), ended(nth(n))),
        ).pipe(
          Effect.andThen(start(nth(41), "acme/ci/check", { repo: "a" })),
          Effect.andThen(ended(nth(41))),
        ),
      );
      yield* its.moveTo(its.now() + 95 * day);
      const client = yield* its.pico();
      const { start, ended, found, did } = client;
      yield* its.quiet;
      const before = (yield* its.query("SELECT id FROM executions")).map(({ id }) => id);
      const pruning = yield* Effect.forkChild(
        client.call("pico/automation/prune", { olderThanDays: 90 }),
      );
      yield* its.quiet;
      yield* its.moveTo(its.now() + 30_000);
      const id = idAt(its.now(), 42);
      yield* start(id, "acme/ci/linger", { sha: "head-of-a", days: 1 });
      const meanwhile = yield* found(nth(41));
      const outcome = yield* Fiber.join(pruning);
      yield* its.quiet;
      yield* sleepFor(its, 2 * day);
      yield* ended(id);
      const after = (yield* its.query("SELECT id FROM executions")).map(({ id }) => id);
      const removed = before.filter((each) => !after.includes(each)).length;
      expect(outcome).toMatchObject({ _tag: "Success", output: { deleted: removed } });
      expect(meanwhile).not.toBeNull();
      expect(count(yield* did, "run-tests head-of-a starts")).toBe(1);
    }).pipe(Effect.scoped),
  );
});

describe("a child", () => {
  it.effect(
    "stays while an execution that used it is open, which goes on with its saved result",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const child = yield* during(its, (client) =>
          Effect.gen(function* () {
            yield* client.start(nth(1), "acme/ci/linger", { sha: "a", days: 100 });
            yield* its.quiet;
            return (yield* client.ended(yield* client.childOf(nth(1)))).id;
          }),
        );
        yield* its.moveTo(its.now() + 95 * day);
        const { ended, found, did } = yield* swept(its);
        expect((yield* found(child))?.parent).toBe(nth(1));
        yield* sleepFor(its, 6 * day);
        expect(yield* ended(nth(1))).toMatchObject({ status: "succeeded", result: "green" });
        expect(count(yield* did, "run-tests a starts")).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays for one that only used it, after the execution that started it was deleted",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const child = yield* during(its, (client) =>
          Effect.gen(function* () {
            yield* client.start(nth(1), "acme/ci/check", { repo: "a" });
            yield* client.ended(nth(1));
            yield* client.start(nth(2), "acme/ci/linger", { sha: "head-of-a", days: 100 });
            yield* its.quiet;
            return yield* client.childOf(nth(1));
          }),
        );
        yield* its.moveTo(its.now() + 95 * day);
        const { ended, found, did } = yield* swept(its);
        expect(yield* found(nth(1))).toBeNull();
        expect(yield* found(child)).toMatchObject({ parent: null, result: "green" });
        yield* sleepFor(its, 6 * day);
        expect(yield* ended(nth(2))).toMatchObject({ status: "succeeded", result: "green" });
        expect(count(yield* did, "run-tests head-of-a starts")).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the execution that used it while it runs, which it wakes when it ends", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* during(its, ({ start, hold, ended }) =>
        Effect.gen(function* () {
          yield* hold("run-tests");
          yield* start(nth(1), "acme/ci/scatter", { name: "a" });
          yield* ended(nth(1));
          yield* its.quiet;
        }),
      );
      yield* its.moveTo(its.now() + 95 * day);
      const { found, release, childOf, ended } = yield* swept(its);
      const kept = yield* found(nth(1));
      yield* release("run-tests");
      yield* ended(yield* childOf(nth(1)));
      yield* its.quiet;
      expect(kept?.status).toBe("succeeded");
      expect(yield* strays(its)).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("runs again for its idempotency key once it was deleted, in the same process", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* during(its, ({ start, ended }) =>
        Effect.andThen(start(nth(1), "acme/ci/check", { repo: "a" }), ended(nth(1))),
      );
      yield* its.moveTo(its.now() + 95 * day);
      const { start, ended, did } = yield* swept(its);
      const id = idAt(its.now(), 2);
      yield* start(id, "acme/ci/check", { repo: "a" });
      expect(yield* ended(id)).toMatchObject({ status: "succeeded" });
      expect(count(yield* did, "run-tests head-of-a ends")).toBe(2);
    }).pipe(Effect.scoped),
  );
});

describe("a fiber that a deleted execution left behind", () => {
  it.effect("does not keep the lines of the others from being saved", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const client = yield* its.pico();
      const { start, ended, found, linesOf } = client;
      yield* start(nth(1), "acme/ci/echo", { text: "a" });
      yield* ended(nth(1));
      yield* its.moveTo(its.now() + 95 * day);
      yield* its.quiet;
      yield* sweep(its, client);
      const id = idAt(its.now(), 2);
      yield* start(id, "acme/ci/echo", { text: "b" });
      yield* ended(id);
      expect(yield* found(nth(1))).toBeNull();
      expect((yield* linesOf(id)).lines[0]?.text).toBe("b");
      expect(yield* its.rows("still here")).toEqual({});
    }).pipe(Effect.scoped),
  );
});

describe("the id of a deleted execution", () => {
  it.effect("starts nothing any more, also when the retention is longer by then", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const id = nth(1);
      yield* during(its, runs(id));
      yield* its.moveTo(its.now() + 95 * day);
      yield* Effect.scoped(swept(its));
      const { start, interrupt, did, ended } = yield* swept(its, { days: 1000 });
      const expired = { _tag: "Expired" };
      expect(yield* start(id, "acme/ci/hurry", { days: 1 })).toEqual(expired);
      expect(yield* start(id, "acme/ci/none", {})).toEqual(expired);
      expect(yield* interrupt(id)).toEqual({ _tag: "NotFound" });
      const next = idAt(its.now(), 2);
      expect(yield* start(next, "acme/ci/none", {})).toEqual({ _tag: "NoAutomation" });
      expect(yield* start(next, "acme/ci/hurry", { days: 1 })).toEqual({ _tag: "Started" });
      yield* ended(next);
      expect(count(yield* did, "hurry starts")).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("holds up no new one that was made while the deleted one ran", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const id = nth(1);
      const between = [2, 3].map((n) => idAt(its.now() + 30_000, n));
      yield* during(its, (client) =>
        Effect.andThen(
          client.start(id, "acme/ci/nap", { seconds: 60 }),
          sleepsOut(its, client, id),
        ),
      );
      yield* its.moveTo(its.now() + 95 * day);
      const answers = [];
      for (const fresh of between)
        answers.push(
          yield* Effect.gen(function* () {
            const client = yield* swept(its);
            return [
              yield* client.start(id, "acme/ci/hurry", { days: 1 }),
              yield* runs(fresh)(client),
              yield* client.start(fresh, "acme/ci/hurry", { days: 1 }),
              count(yield* client.did, "hurry starts"),
            ];
          }).pipe(Effect.scoped),
        );
      const each = [{ _tag: "Expired" }, { _tag: "Started" }, { _tag: "Duplicate" }];
      expect(answers).toEqual([
        [...each, 1],
        [...each, 2],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("starts nothing when its time is 0 and no other was deleted", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const id = "0000000000AAAAAAAA00000001";
      yield* during(its, runs(id));
      yield* its.moveTo(its.now() + 95 * day);
      const { found, start, did } = yield* swept(its);
      expect(yield* found(id)).toBeNull();
      expect(yield* start(id, "acme/ci/hurry", { days: 1 })).toEqual({ _tag: "Expired" });
      yield* its.quiet;
      expect(count(yield* did, "hurry starts")).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("starts nothing when it was made with a time later than its start", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const id = idAt(its.now() + 100 * day, 1);
      yield* during(its, runs(id));
      yield* its.moveTo(its.now() + 95 * day);
      const fresh = idAt(its.now(), 2);
      const early = yield* Effect.scoped(Effect.flatMap(swept(its), runs(fresh)));
      yield* its.moveTo(its.now() + 96 * day);
      const { start, found } = yield* swept(its);
      expect(early).toEqual({ _tag: "Started" });
      expect([yield* found(id), yield* found(fresh)]).toEqual([null, null]);
      expect(yield* start(id, "acme/ci/hurry", { days: 1 })).toEqual({ _tag: "Expired" });
    }).pipe(Effect.scoped),
  );

  it.effect("holds up no new one after the clock of the machine was ahead for a while", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const id = nth(1);
      const right = its.now() + minute;
      yield* during(its, (client) =>
        Effect.gen(function* () {
          yield* client.start(id, "acme/ci/nap", { seconds: 60 });
          yield* sleepFor(its, 2 * day);
          yield* sleepsOut(its, client, id);
        }),
      );
      yield* its.moveTo(right + 4 * day);
      yield* Effect.scoped(swept(its, { days: 1 }));
      yield* its.moveTo(right);
      const client = yield* its.pico();
      expect(yield* client.found(id)).toBeNull();
      expect(yield* client.start(id, "acme/ci/hurry", { days: 1 })).toEqual({ _tag: "Expired" });
      expect(yield* runs(idAt(its.now(), 2))(client)).toEqual({ _tag: "Started" });
      expect(count(yield* client.did, "hurry starts")).toBe(1);
    }).pipe(Effect.scoped),
  );
});

describe("a cron automation", () => {
  const monthly = { expression: "0 3 1 * *", payload: () => ({ repo: "a" }) };
  const options = { crons: always(monthly) };

  it.effect(
    "does not run again for a due time whose run was deleted, and runs at the next one",
    () =>
      Effect.gen(function* () {
        const its = yield* world();
        const months = ({ list }: Client) =>
          Effect.map(list({ automation: "acme/ci/check" }), (all) =>
            all.map(({ started }) => DateTime.toPartsUtc(DateTime.makeUnsafe(started)).month),
          );
        const [first, deleted] = yield* Effect.gen(function* () {
          const client = yield* its.pico(options);
          yield* sleepFor(its, 35 * day);
          for (const { id } of yield* client.list({})) yield* client.ended(id);
          const ran = yield* months(client);
          yield* sleepFor(its, 10 * day);
          yield* sweep(its, client, 7);
          return [ran, yield* months(client)];
        }).pipe(Effect.scoped);
        const client = yield* swept(its, { ...options, days: 7 });
        const restarted = yield* months(client);
        yield* sleepFor(its, 20 * day);
        expect([first, deleted, restarted, yield* months(client)]).toEqual([[2], [], [], [3]]);
      }).pipe(Effect.scoped),
  );

  it.effect("holds up no id once its runs and their children are deleted", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const client = yield* its.pico(options);
      const { list, ended, start, until } = client;
      yield* sleepFor(its, 35 * day);
      yield* until("run-tests head-of-a ends");
      const ran = yield* list({});
      for (const { id } of ran) yield* ended(id);
      yield* sleepFor(its, 10 * day);
      yield* sweep(its, client, 7);
      expect([ran.length, yield* list({})]).toEqual([2, []]);
      expect(yield* start(idAt(0, 1), "acme/ci/none", {})).toEqual({ _tag: "NoAutomation" });
    }).pipe(Effect.scoped),
  );
});

describe("an execution whose idempotency key a deleted one had", () => {
  it.effect("is not interrupted by an interrupt that reached the deleted one late", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* during(its, ({ start, ended, interrupt, hold, release, until }) =>
        Effect.gen(function* () {
          yield* hold("run-tests");
          yield* start(nth(1), "acme/ci/check", { repo: "a" });
          yield* until("run-tests head-of-a starts");
          yield* interrupt(nth(1));
          yield* ended(nth(1));
          yield* release("run-tests");
          yield* its.quiet;
        }),
      );
      yield* loses(its, "deferred");
      yield* its.moveTo(its.now() + 95 * day);
      const client = yield* its.pico();
      const { start, ended, list } = client;
      yield* its.quiet;
      yield* pruned(its, client, 90);
      expect(yield* list({})).toEqual([]);
      const id = idAt(its.now(), 2);
      yield* start(id, "acme/ci/check", { repo: "a" });
      expect(yield* ended(id)).toMatchObject({ status: "succeeded", error: null });
    }).pipe(Effect.scoped),
  );

  it.effect("sleeps on a clock of its own when that of the deleted one was due just before", () =>
    Effect.gen(function* () {
      const its = yield* world();
      const client = yield* its.pico();
      const { start, ended, hold, list, execution } = client;
      const due = its.now() + 95 * day;
      yield* start(nth(1), "acme/ci/hasten", { days: 95 });
      yield* ended(nth(1));
      yield* its.moveTo(due - 25_000);
      yield* its.quiet;
      const pruning = yield* Effect.forkChild(
        client.call("pico/automation/prune", { olderThanDays: 90 }),
      );
      yield* its.quiet;
      yield* its.moveTo(due + 1000);
      yield* its.quiet;
      const before = yield* list({});
      yield* its.moveTo(due + 6000);
      yield* Fiber.join(pruning);
      expect(yield* list({})).toEqual([]);
      expect(before).toHaveLength(2);
      yield* hold("hurry");
      const id = idAt(its.now(), 2);
      yield* start(id, "acme/ci/hasten", { days: 95 });
      yield* its.quiet;
      expect((yield* execution(id)).status).toBe("running");
    }).pipe(Effect.scoped),
  );
});

describe("what reaches an execution long after it ended", () => {
  it.effect.each([{ off: [] }, { off: ["ci"] }] as const)(
    "leaves nothing behind once it is deleted: a clock that lost a race, with $off off",
    (options) =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, ({ start, ended }) =>
          Effect.andThen(start(nth(1), "acme/ci/hurry", { days: 92 }), ended(nth(1))),
        );
        yield* its.moveTo(its.now() + 95 * day);
        yield* swept(its, options);
        expect(yield* its.rows(nth(1))).toEqual({});
        expect(yield* strays(its)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([{ off: [] }, { off: ["ci"] }] as const)(
    "leaves nothing behind once it is deleted: the end of a child and an interrupt it never got, with $off off",
    (options) =>
      Effect.gen(function* () {
        const its = yield* world();
        yield* during(its, ({ start, ended, interrupt, hold, until }) =>
          Effect.gen(function* () {
            yield* start(nth(1), "acme/ci/scatter", { name: "a" });
            yield* ended(nth(1));
            yield* hold("announce");
            yield* start(nth(2), "acme/ci/release", { name: "a" });
            yield* until("announce starts");
            yield* interrupt(nth(2));
            yield* ended(nth(2));
            yield* its.quiet;
          }),
        );
        const lost = yield* loses(its, "resume", "deferred");
        yield* its.moveTo(its.now() + 95 * day);
        yield* swept(its, options);
        expect(lost).toEqual(["deferred", "resume"]);
        expect(yield* its.query("SELECT id FROM executions")).toEqual([]);
        expect(yield* strays(its)).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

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
          refused.push((yield* client.call("pico/automation/prune", { olderThanDays: days })).code);
        const ids = Effect.map(client.list({}), (all) => all.map(({ id }) => id).toSorted());
        const kept = yield* ids;
        const deleted = yield* pruned(its, client, 90);
        expect({ refused, kept, deleted, left: yield* ids }).toEqual({
          refused: ["invalid", "invalid", "invalid"],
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

  it.effect("deletes nothing before half a minute has passed, and starts the wait again when the clock ran ahead of its timer", () =>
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

  it.effect("answers 0 and deletes nothing while no plugin that is on registers an automation", () =>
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
