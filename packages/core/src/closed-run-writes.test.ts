import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Action, Plugin, type SessionId, Sessions, Transcript } from "@pico/plugin-api";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { probe, probeSharingSql } from "../test/probe.ts";
import {
  type Answer,
  call,
  linesOf,
  models,
  reply,
  scripted,
  scriptedBySession,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const parent = sessionId("P1");
const helper = sessionId("C1");
const late = sessionId("C2");
const other = sessionId("X1");

const outcome = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit)
    ? "written"
    : Cause.hasInterruptsOnly(exit.cause)
      ? "interrupted"
      : Cause.pretty(exit.cause);

const Spawn = Plugin.api("test/spawn", {
  actions: {
    spawn: Action.command({
      description: "Start a helper session and report to another session.",
      expose: "eager",
      session: true,
      output: Schema.Struct({}),
    }),
  },
});

const spawnAndReport = (session: SessionId, tag: string) =>
  Effect.all([
    Effect.exit(Sessions.create({ id: late, parent: session, cwd: "/work/C2" })),
    Effect.exit(Sessions.send(other, input(tag, "The helper started."))),
  ]).pipe(Effect.map((exits) => exits.map(outcome)));

const reached = Effect.all([
  Sessions.exists(late),
  Effect.map(Transcript.read(other), (entries) => linesOf(entries)),
]);

const setUp = Effect.gen(function* () {
  yield* Sessions.create({ id: parent, cwd: "/work/P1" });
  yield* Sessions.create({ id: other, cwd: "/work/X1" });
});

describe("Sessions.create and Sessions.send from a run", () => {
  it.effect(
    "go through while the run is open, and once the run's own interrupt closed it are interrupted and write nothing",
    () =>
      Effect.gen(function* () {
        const tried = yield* Deferred.make<ReadonlyArray<ReadonlyArray<string>>>();
        const spawn = Plugin.define(Spawn, {
          setup: () =>
            Effect.succeed({
              spawn: {
                run: (_input, { session }) =>
                  Effect.gen(function* () {
                    const open = yield* Effect.exit(
                      Sessions.create({ id: helper, parent: session, cwd: "/work/C1" }),
                    );
                    yield* Effect.orDie(Sessions.interrupt(session));
                    const closed = yield* spawnAndReport(session, "N9");
                    yield* Deferred.succeed(tried, [[outcome(open)], closed]);
                    return {};
                  }),
              },
            }),
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "spawn_spawn", {})));
        const result = yield* Effect.gen(function* () {
          yield* setUp;
          yield* Sessions.send(parent, input("N1", "Start a helper, then stop."));
          const outcomes = yield* Deferred.await(tried);
          return { outcomes, helper: yield* Sessions.exists(helper), reached: yield* reached };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), spawn] })));
        expect(result).toStrictEqual({
          outcomes: [["written"], ["interrupted", "interrupted"]],
          helper: true,
          reached: [false, []],
        });
      }),
  );

  it.effect(
    "by a handler that ignores the interrupt of its run's subtree and finishes after it commits are interrupted and write nothing",
    () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const tried = yield* Deferred.make<ReadonlyArray<string>>();
        const spawn = Plugin.define(Spawn, {
          setup: () =>
            Effect.succeed({
              spawn: {
                run: (_input, { session }) =>
                  Effect.uninterruptible(
                    Deferred.succeed(ready, undefined).pipe(
                      Effect.andThen(Deferred.await(go)),
                      Effect.andThen(spawnAndReport(session, "N9")),
                      Effect.flatMap((outcomes) => Deferred.succeed(tried, outcomes)),
                      Effect.as({}),
                    ),
                  ),
              },
            }),
        });
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "spawn_spawn", {})));
        const result = yield* Effect.gen(function* () {
          yield* setUp;
          yield* Sessions.send(parent, input("N1", "Start a helper."));
          yield* Deferred.await(ready);
          const stopping = yield* Effect.forkChild(Sessions.interrupt(parent, { children: true }));
          yield* transcriptOnce(parent, (entries) =>
            linesOf(entries).includes("run-end Interrupted"),
          );
          yield* Deferred.succeed(go, undefined);
          yield* Fiber.join(stopping);
          return { outcomes: yield* Deferred.await(tried), reached: yield* reached };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), spawn] })));
        expect(result).toStrictEqual({
          outcomes: ["interrupted", "interrupted"],
          reached: [false, []],
        });
      }),
  );

  it.effect(
    "by a handler that reached them before its run's subtree interrupt are written before the interrupt commits, so the interrupt closes the run they start and no reader after the commit misses the session they made",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const ready = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const queued = yield* Deferred.make<void>();
        const tried = yield* Deferred.make<ReadonlyArray<string>>();
        const spawn = Plugin.define(Spawn, {
          setup: () =>
            Effect.succeed({
              spawn: {
                run: (_input, { session }) =>
                  Effect.uninterruptible(
                    Effect.gen(function* () {
                      yield* Deferred.succeed(ready, undefined);
                      yield* Deferred.await(go);
                      const queue = <A, E, R>(write: Effect.Effect<A, E, R>) =>
                        Effect.forkChild(Effect.exit(write), { startImmediately: true });
                      const writes = [
                        yield* queue(
                          Sessions.create({ id: late, parent: session, cwd: "/work/C2" }),
                        ),
                        yield* queue(Sessions.send(helper, input("N9", "Report back."))),
                      ];
                      yield* Deferred.succeed(queued, undefined);
                      const exits = yield* Fiber.joinAll(writes);
                      yield* Deferred.succeed(tried, exits.map(outcome));
                      return {};
                    }),
                  ),
              },
            }),
        });
        const provider = scriptedBySession([[parent, [reply(call("c1", "spawn_spawn", {}))]]]);
        const result = yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* setUp;
          yield* Sessions.create({ id: helper, parent, cwd: "/work/C1" });
          yield* Sessions.send(parent, input("N1", "Start a helper."));
          yield* Deferred.await(ready);
          const holding = yield* Deferred.make<void>();
          const hold = yield* Deferred.make<void>();
          const holder = yield* Effect.forkChild(
            sql.withTransaction(
              Deferred.succeed(holding, undefined).pipe(Effect.andThen(Deferred.await(hold))),
            ),
          );
          yield* Deferred.await(holding);
          yield* Deferred.succeed(go, undefined);
          yield* Deferred.await(queued);
          const stopping = yield* Effect.forkChild(Sessions.interrupt(parent, { children: true }), {
            startImmediately: true,
          });
          const reader = yield* Effect.forkChild(Sessions.exists(late), {
            startImmediately: true,
          });
          yield* Deferred.succeed(hold, undefined);
          yield* Fiber.join(holder);
          const afterCommit = yield* Fiber.join(reader);
          yield* Fiber.join(stopping);
          return {
            outcomes: yield* Deferred.await(tried),
            afterCommit,
            helper: linesOf(yield* Transcript.read(helper)),
          };
        }).pipe(
          Effect.provide(probeSharingSql({ database, plugins: [provider, models(), spawn] })),
        );
        expect(result).toStrictEqual({
          outcomes: ["written", "written"],
          afterCommit: true,
          helper: ["input Report back.", "run-start", "run-end Interrupted"],
        });
      }),
  );

  const leftInScope = (last: Answer, runEnd: string) =>
    Effect.gen(function* () {
      const go = yield* Deferred.make<void>();
      const tried = yield* Deferred.make<ReadonlyArray<string>>();
      const spawn = Plugin.define(Spawn, {
        setup: () =>
          Effect.gen(function* () {
            const scope = yield* FiberSet.make<void>();
            return {
              spawn: {
                run: (_input, { session }) =>
                  FiberSet.run(
                    scope,
                    Deferred.await(go).pipe(
                      Effect.andThen(spawnAndReport(session, "N9")),
                      Effect.flatMap((outcomes) => Deferred.succeed(tried, outcomes)),
                    ),
                  ).pipe(Effect.as({})),
              },
            };
          }),
      });
      const provider = yield* scripted();
      yield* provider.answer(reply(call("c1", "spawn_spawn", {})), last);
      const result = yield* Effect.gen(function* () {
        yield* setUp;
        yield* Sessions.send(parent, input("N1", "Start a helper later."));
        yield* transcriptOnce(parent, (entries) => linesOf(entries).includes(runEnd));
        yield* Deferred.succeed(go, undefined);
        return { outcomes: yield* Deferred.await(tried), reached: yield* reached };
      }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), spawn] })));
      expect(result.outcomes).toStrictEqual(["written", "written"]);
      expect(result.reached[0]).toBe(true);
      expect(result.reached[1].slice(0, 2)).toStrictEqual([
        "input The helper started.",
        "run-start",
      ]);
    });

  it.effect(
    "by work an ended run left in its plugin's scope go through, as a job's report does",
    () => leftInScope(reply(text("It will start.")), "run-end Done"),
  );

  it.effect("by work a failed run left in its plugin's scope go through", () =>
    leftInScope(Effect.die("the provider broke"), "run-end Failed: the provider broke"),
  );
});
