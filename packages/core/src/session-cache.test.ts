import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  type Entry,
  Hooks,
  Plugin,
  type ProviderResult,
  Seq,
  Sessions,
  type SessionId,
  Transcript,
} from "@pico/plugin-api";
import { errors } from "../test/conversation.ts";
import { counting } from "../test/counting.ts";
import { input, sessionId, t0, tempFile } from "../test/fixtures.ts";
import { echo } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  error,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const s1 = sessionId("S1");
const s2 = sessionId("S2");
const minute = 60_000;

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (value: A) => boolean) =>
  read.pipe(
    Effect.tap(() => Effect.yieldNow),
    Effect.repeat({ until: done, times: 1000 }),
  );

const listed = Effect.map(Sessions.cached(), (sessions) =>
  sessions.toSorted((a, b) => (a.id < b.id ? -1 : 1)),
);

const runOnce = (session: SessionId, tag: string) =>
  Effect.gen(function* () {
    yield* Sessions.send(session, input(tag, "Is the printer back?"));
    return yield* transcriptOnce(session, runEnds(1));
  });

const Slow = Plugin.api("test/slow", {
  actions: {
    wait: Action.command({
      description: "Wait some minutes.",
      expose: "eager",
      input: Schema.Struct({ minutes: Schema.Finite }),
      output: Schema.Struct({}),
    }),
  },
});

const slow = Plugin.define(Slow, {
  setup: () =>
    Effect.succeed({
      wait: { run: ({ minutes }) => Effect.as(Effect.sleep(Duration.minutes(minutes)), {}) },
    }),
});

describe("the session cache", () => {
  it.effect(
    "loads a session once while its model calls come within 5 minutes of the last one, and again after 5 idle minutes",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(t0);
        const provider = yield* scripted();
        const counted = counting();
        yield* provider.answer(
          reply(call("c1", "slow_wait", { minutes: 4 })),
          reply(call("c2", "slow_wait", { minutes: 6 })),
          reply(text("Waited.")),
          reply(text("Hi.")),
        );
        const loads = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Wait twice."));
          yield* until(
            Effect.sync(() => provider.received.length),
            (calls) => calls === 1,
          );
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          yield* TestClock.adjust("4 minutes");
          const afterFour = counted.inits.length;
          yield* TestClock.adjust("6 minutes");
          yield* transcriptOnce(s1, runEnds(1));
          const afterSix = counted.inits.length;
          yield* TestClock.adjust("299 seconds");
          const idle = yield* Sessions.cached();
          yield* TestClock.adjust("1 second");
          const expired = yield* Sessions.cached();
          yield* Sessions.send(s1, input("N2", "Hi again."));
          yield* transcriptOnce(s1, runEnds(2));
          return { afterFour, afterSix, idle, expired, last: counted.inits.length };
        }).pipe(
          Effect.provide(probe({ plugins: [provider.plugin, models(), slow, counted.plugin] })),
        );
        expect(provider.received).toHaveLength(4);
        expect(loads).toStrictEqual({
          afterFour: 1,
          afterSix: 2,
          idle: [{ id: s1, lastUsed: t0 + 10 * minute }],
          expired: [],
          last: 3,
        });
      }),
  );

  it.effect(
    "lists the cached sessions with the time of their last release, and drops one at evict or after 5 idle minutes",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(t0);
        const provider = yield* scripted();
        const during: Array<ReadonlyArray<unknown>> = [];
        const listing = (result: ProviderResult) =>
          Effect.as(
            Effect.flatMap(Sessions.cached(), (sessions) =>
              Effect.sync(() => during.push(sessions)),
            ),
            result,
          );
        yield* provider.answer(
          listing(error({ _tag: "Transient", message: "529 Overloaded", after: 2 * minute })),
          listing(reply(text("Yes."))),
          reply(text("Hi.")),
        );
        const lists = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.create({ id: s2, cwd: "/work/S2" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* until(
            Effect.sync(() => provider.received.length),
            (calls) => calls === 1,
          );
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          yield* TestClock.adjust("2 minutes");
          yield* transcriptOnce(s1, runEnds(1));
          const one = yield* listed;
          yield* TestClock.adjust("1 minute");
          yield* runOnce(s2, "M1");
          const two = yield* listed;
          yield* Sessions.evict([sessionId("S9")]);
          const unknown = yield* listed;
          yield* Sessions.evict([s1]);
          const evicted = yield* listed;
          yield* TestClock.adjust("299 seconds");
          const idle = yield* listed;
          yield* TestClock.adjust("1 second");
          return { one, two, unknown, evicted, idle, expired: yield* listed };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(during).toStrictEqual([[{ id: s1, lastUsed: t0 }], [{ id: s1, lastUsed: t0 }]]);
        const first = { id: s1, lastUsed: t0 + 2 * minute };
        const second = { id: s2, lastUsed: t0 + 3 * minute };
        expect(lists).toStrictEqual({
          one: [first],
          two: [first, second],
          unknown: [first, second],
          evicted: [second],
          idle: [second],
          expired: [],
        });
      }),
  );

  it.effect(
    "dates lastUsed to the end of a long model call and counts the 5 idle minutes from there",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(t0);
        const provider = yield* scripted();
        const answered = yield* Deferred.make<void>();
        yield* provider.answer(Effect.as(Deferred.await(answered), reply(text("Yes."))));
        const lists = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* until(
            Effect.sync(() => provider.received.length),
            (calls) => calls === 1,
          );
          yield* TestClock.adjust("4 minutes");
          const during = yield* listed;
          yield* Deferred.succeed(answered, undefined);
          yield* transcriptOnce(s1, runEnds(1));
          const released = yield* listed;
          yield* TestClock.adjust("299 seconds");
          const idle = yield* listed;
          yield* TestClock.adjust("1 second");
          return { during, released, idle, expired: yield* listed };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        const released = [{ id: s1, lastUsed: t0 + 4 * minute }];
        expect(lists).toStrictEqual({
          during: [{ id: s1, lastUsed: t0 }],
          released,
          idle: released,
          expired: [],
        });
      }),
  );

  it.effect(
    "lists a session while its load runs, dated to the load's start, so evicting every listed id makes the next model call load afresh",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(t0);
        const provider = yield* scripted();
        const counted = counting();
        const loading = yield* Deferred.make<void>();
        const loaded = yield* Deferred.make<void>();
        const Gated = Plugin.api("test/gated", {});
        const gated = Plugin.define(Gated, {
          setup: () =>
            Hooks.context({
              init: (context) =>
                Effect.gen(function* () {
                  if (yield* Deferred.isDone(loaded)) return context;
                  yield* Deferred.succeed(loading, undefined);
                  yield* Deferred.await(loaded);
                  return context;
                }),
              entry: (context) => Effect.succeed(context),
            }),
        });
        yield* provider.answer(
          reply(call("c1", "echo_echo", { text: "x" })),
          reply(text("The printer is back.")),
        );
        const seen = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          yield* Deferred.await(loading);
          yield* TestClock.adjust("5 seconds");
          const whileLoading = yield* listed;
          yield* Sessions.evict(whileLoading.map(({ id }) => id));
          yield* Deferred.succeed(loaded, undefined);
          const entries = yield* transcriptOnce(s1, runEnds(1));
          return { whileLoading, end: linesOf(entries).at(-1), after: yield* listed };
        }).pipe(
          Effect.provide(
            probe({ plugins: [provider.plugin, models(), echo, gated, counted.plugin] }),
          ),
        );
        expect(seen).toStrictEqual({
          whileLoading: [{ id: s1, lastUsed: t0 }],
          end: "run-end Done",
          after: [{ id: s1, lastUsed: t0 + 5_000 }],
        });
        expect(provider.received).toHaveLength(2);
        expect(counted.inits).toStrictEqual([s1, s1]);
      }),
  );

  it.effect("is neither filled nor touched by reading a transcript", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(t0);
      const provider = yield* scripted();
      yield* provider.answer(reply(text("Yes.")));
      const lists = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* runOnce(s1, "N1");
        const before = yield* listed;
        yield* TestClock.adjust("1 minute");
        yield* Transcript.read(s1);
        const read = yield* listed;
        yield* TestClock.adjust("4 minutes");
        const expired = yield* listed;
        yield* Transcript.read(s1);
        return { before, read, expired, reread: yield* listed };
      }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
      expect(lists).toStrictEqual({
        before: [{ id: s1, lastUsed: t0 }],
        read: [{ id: s1, lastUsed: t0 }],
        expired: [],
        reread: [],
      });
    }),
  );

  it.effect("drops a deleted session and every child it deleted", () =>
    Effect.gen(function* () {
      const root = sessionId("R");
      const child = sessionId("R1");
      const grandchild = sessionId("R11");
      const other = sessionId("X");
      const provider = yield* scripted();
      yield* provider.answer(...Array(4).fill(reply(text("Yes."))));
      const lists = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: root, cwd: "/w/r" });
        yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
        yield* Sessions.create({ id: grandchild, parent: child, cwd: "/w/r11" });
        yield* Sessions.create({ id: other, cwd: "/w/o" });
        for (const session of [root, child, grandchild, other]) yield* runOnce(session, "N1");
        const before = yield* listed;
        yield* Sessions.delete(root);
        return { before, after: yield* listed };
      }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
      expect({
        before: lists.before.map(({ id }) => id),
        after: lists.after.map(({ id }) => id),
      }).toStrictEqual({ before: [root, child, grandchild, other].toSorted(), after: [other] });
    }),
  );

  it.effect(
    "drops a deleted session and its child though the delete is interrupted right after it commits",
    () =>
      Effect.gen(function* () {
        const root = sessionId("R");
        const child = sessionId("R1");
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")), reply(text("Yes.")));
        const outcome = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: root, cwd: "/w/r" });
          yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
          for (const session of [root, child]) yield* runOnce(session, "N1");
          const before = yield* listed;
          // bun:sqlite commits without yielding; one op per slice lets the interrupt land right after the commit.
          const deleting = yield* Effect.forkChild(
            Sessions.delete(root).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
          );
          yield* Sessions.exists(root).pipe(
            Effect.tap(() => Effect.yieldNow),
            Effect.repeat({ until: (exists) => !exists }),
          );
          yield* Fiber.interrupt(deleting);
          return {
            before: before.map(({ id }) => id),
            after: (yield* listed).map(({ id }) => id),
            exists: [yield* Sessions.exists(root), yield* Sessions.exists(child)],
          };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(outcome).toStrictEqual({ before: [root, child], after: [], exists: [false, false] });
      }),
  );

  it.effect("keeps no failed load, so the next model call loads again", () =>
    errors((logs) =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Yes.")), reply(text("Fixed.")));
        const setStop = (stop: string) => {
          const raw = new Database(database);
          raw.run(
            `UPDATE entries SET data = json_set(data, '$.stop', '${stop}') WHERE kind = 'model-result'`,
          );
          raw.close();
        };
        const { later, failed, after } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          const first = yield* runOnce(s1, "N1");
          const end = first.at(-1)?.seq ?? Seq.make(0);
          const runEndsAfter = (count: number) =>
            until(
              Transcript.read(s1, { order: "asc", after: end }),
              (entries: ReadonlyArray<Entry>) => runEnds(count)(entries),
            );
          yield* Sessions.evict([s1]);
          setStop("sideways");
          yield* Sessions.send(s1, input("N2", "Again?"));
          yield* runEndsAfter(1);
          const failed = yield* Sessions.cached();
          setStop("end");
          yield* Sessions.send(s1, input("N3", "And now?"));
          const later = yield* runEndsAfter(2);
          return { later, failed, after: yield* Sessions.cached() };
        }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
        const lines = linesOf(later);
        expect(lines.slice(0, 2)).toStrictEqual(["input Again?", "run-start"]);
        expect(lines[2]).toMatch(/^run-end Failed: Expected "end" \| "length"/u);
        expect(lines.slice(3)).toStrictEqual([
          "input And now?",
          "run-start",
          "Reply Fixed.",
          "run-end Done",
        ]);
        expect(failed).toStrictEqual([]);
        expect(after.map(({ id }) => id)).toStrictEqual([s1]);
        expect(logs).toStrictEqual(["the run stopped on an error"]);
      }),
    ),
  );
});
