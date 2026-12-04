import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  type Entry,
  Lifecycle,
  Plugin,
  Seq,
  type SessionId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { transcriptIn } from "../test/file.ts";
import { input, inputEntry, sessionId, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import { held, models, reply, scripted, text } from "../test/scripted.ts";
import { heldAt, liveObjects, settle } from "../test/tails.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

const withCore = <A, E>(
  file: string,
  body: Effect.Effect<A, E, Sessions | Transcript>,
  plugins: ReadonlyArray<Definition> = held,
) => Effect.provide(body, probe({ database: file, plugins }));

const lastSeq = (session: SessionId) =>
  Effect.map(Transcript.read(session), (entries) => entries.at(-1)?.seq ?? Seq.make(0));

const into = (seen: Queue.Queue<Entry>) => (entry: Entry) =>
  Effect.asVoid(Queue.offer(seen, entry));

const Detached = Plugin.api("test/detached", {});

const detachedTail = (
  forked: Deferred.Deferred<Fiber.Fiber<void>>,
  each: (entry: Entry) => Effect.Effect<void>,
) =>
  Plugin.define(Detached, {
    setup: () =>
      Lifecycle.afterStartup(
        Effect.flatMap(
          Effect.forkDetach(Stream.runForEach(Transcript.tail(Seq.make(0)), each)),
          (fiber) => Deferred.succeed(forked, fiber),
        ),
      ),
  });

const shutDown = (each: (entry: Entry) => Effect.Effect<void>, between: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const file = yield* tempFile;
    const s1 = sessionId("S1");
    const forked = yield* Deferred.make<Fiber.Fiber<void>>();
    const scope = yield* Scope.make();
    const core = yield* Layer.buildWithScope(
      probe({ database: file, plugins: [...held, detachedTail(forked, each)] }),
      scope,
    );
    yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/w" });
      yield* Sessions.send(s1, input("N1", "Print a test page."));
    }).pipe(Effect.provideContext(core));
    const tail = yield* Deferred.await(forked);
    yield* between;
    yield* Scope.close(scope, Exit.void);
    return { tail, file, s1 };
  });

const endedByInterruption = (exit: Exit.Exit<void>) =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);

describe("Transcript.tail and commits", () => {
  it.effect(
    "a read from another fiber waits for a pico.db transaction that is still open, then sees only what it committed",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2] = [sessionId("S1"), sessionId("S2")];
        const [whileHeld, committed, whileDoomed, rolledBack] = yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/w/1" });
            yield* Sessions.create({ id: s2, cwd: "/w/2" });
            const commit = yield* heldAt(2);
            const sending = yield* Effect.forkChild(
              commit.hold(Sessions.send(s1, input("N1", "Print a test page."))),
              { startImmediately: true },
            );
            yield* commit.reached;
            const reading = yield* Effect.forkChild(Transcript.read(s1), {
              startImmediately: true,
            });
            yield* settle;
            const whileHeld = reading.pollUnsafe();
            yield* commit.release;
            yield* Fiber.join(sending);
            const committed = yield* Fiber.join(reading);
            const rollback = yield* heldAt(2);
            const doomed = yield* Effect.forkChild(
              rollback.hold(Sessions.send(s2, input("N1", "Cancel the job."))),
              { startImmediately: true },
            );
            yield* rollback.reached;
            const late = yield* Effect.forkChild(Transcript.read(s2), { startImmediately: true });
            yield* settle;
            const whileDoomed = late.pollUnsafe();
            yield* Fiber.interrupt(doomed);
            return [whileHeld, committed, whileDoomed, yield* Fiber.join(late)] as const;
          }),
        );
        expect(whileHeld).toBeUndefined();
        expect(committed.map((entry) => entry.kind)).toStrictEqual(["input", "run-start"]);
        expect(committed).toStrictEqual(transcriptIn(file, s1));
        expect(whileDoomed).toBeUndefined();
        expect(rolledBack).toStrictEqual([]);
        expect(transcriptIn(file, s2)).toStrictEqual([]);
      }),
  );

  it.effect(
    "a row a transaction appends reaches a tail that has read every row only after the commit; a rolled-back row never does, and the rows committed after it still arrive",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2, s3] = [sessionId("S1"), sessionId("S2"), sessionId("S3")];
        const result = yield* withCore(
          file,
          Effect.gen(function* () {
            for (const session of [s1, s2, s3]) yield* Sessions.create({ id: session, cwd: "/w" });
            yield* Sessions.send(s1, input("N1", "Is the printer on?"));
            const seen = yield* Queue.unbounded<Entry>();
            yield* Effect.forkChild(
              Stream.runForEach(Transcript.tail(yield* lastSeq(s1)), into(seen)),
              { startImmediately: true },
            );
            const commit = yield* heldAt(2);
            const sending = yield* Effect.forkChild(
              commit.hold(Sessions.send(s2, input("N1", "Print a test page."))),
              { startImmediately: true },
            );
            yield* commit.reached;
            yield* settle;
            const beforeCommit = yield* Queue.size(seen);
            yield* commit.release;
            yield* Fiber.join(sending);
            const committed = yield* Queue.takeN(seen, 2);
            const rollback = yield* heldAt(2);
            const doomed = yield* Effect.forkChild(
              rollback.hold(Sessions.send(s3, input("N1", "Cancel the job."))),
              { startImmediately: true },
            );
            yield* rollback.reached;
            yield* settle;
            const beforeRollback = yield* Queue.size(seen);
            yield* Fiber.interrupt(doomed);
            const later = yield* Sessions.send(s1, input("N2", "Is it printing?"));
            return {
              beforeCommit,
              committed,
              beforeRollback,
              next: yield* Queue.take(seen),
              later,
            };
          }),
        );
        expect(result.beforeCommit).toBe(0);
        expect(result.committed).toStrictEqual(transcriptIn(file, s2));
        expect(result.committed.map((entry) => entry.kind)).toStrictEqual(["input", "run-start"]);
        expect(result.beforeRollback).toBe(0);
        expect(transcriptIn(file, s3)).toStrictEqual([]);
        expect(result.next).toStrictEqual(inputEntry(result.later, s1, 0, "N2", "Is it printing?"));
      }),
  );

  it.effect("a tail that has read every row gets the reply and the run-end a run appends", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      const provider = yield* scripted();
      const got = yield* withCore(
        file,
        Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/w" });
          yield* Sessions.send(s1, input("N1", "Is the printer on?"));
          const reader = yield* Effect.forkChild(
            Stream.runCollect(Stream.take(Transcript.tail(yield* lastSeq(s1), { session: s1 }), 2)),
            { startImmediately: true },
          );
          yield* provider.answer(reply(text("It is on.")));
          return yield* Fiber.join(reader);
        }),
        [provider.plugin, models()],
      );
      expect(got.map((entry) => entry.kind)).toStrictEqual(["model-result", "run-end"]);
      expect(got).toStrictEqual(transcriptIn(file, s1).slice(2));
    }),
  );

  it.effect(
    "a tail that waits for rows when core shuts down ends by interruption, even when its consumer runs outside every plugin scope",
    () =>
      Effect.gen(function* () {
        const seen = yield* Queue.unbounded<Entry>();
        const { tail, file, s1 } = yield* shutDown(into(seen), Effect.asVoid(Queue.takeN(seen, 2)));
        expect(endedByInterruption(yield* Fiber.await(tail))).toBe(true);
        expect(transcriptIn(file, s1).map((entry) => entry.kind)).toStrictEqual([
          "input",
          "run-start",
        ]);
      }),
  );

  it.effect(
    "a tail whose consumer is busy when core shuts down gives it the rest of the page it read before, then ends by interruption at its next read, without reading pico.db",
    () =>
      Effect.gen(function* () {
        const entered = yield* Deferred.make<void>();
        const gate = yield* Deferred.make<void>();
        const seen = yield* Queue.unbounded<Entry>();
        const { tail, file, s1 } = yield* shutDown(
          (entry) =>
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.andThen(into(seen)(entry)),
            ),
          Deferred.await(entered),
        );
        yield* Deferred.succeed(gate, undefined);
        const exit = yield* Fiber.await(tail);
        expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "succeeded").not.toMatch(
          /closed database/u,
        );
        expect(endedByInterruption(exit)).toBe(true);
        expect(yield* Queue.clear(seen)).toStrictEqual(transcriptIn(file, s1));
      }),
  );

  it.effect(
    "a tail whose read waits for a pico.db transaction when core shuts down ends by interruption, without reading the closed pico.db",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const scope = yield* Scope.make();
        const core = yield* Layer.buildWithScope(probe({ database: file, plugins: held }), scope);
        const commit = yield* heldAt(2);
        const [sending, tail] = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/w" });
          const sending = yield* Effect.forkChild(
            commit.hold(Sessions.send(s1, input("N1", "Print a test page."))),
            { startImmediately: true },
          );
          yield* commit.reached;
          const tail = yield* Effect.forkChild(Stream.runDrain(Transcript.tail(Seq.make(0))), {
            startImmediately: true,
          });
          yield* settle;
          return [sending, tail] as const;
        }).pipe(Effect.provideContext(core));
        yield* Scope.close(scope, Exit.void);
        yield* commit.release;
        yield* Fiber.await(sending);
        const exit = yield* Fiber.await(tail);
        expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "succeeded").not.toMatch(
          /closed database|cannot be reused/u,
        );
        expect(endedByInterruption(exit)).toBe(true);
      }),
  );

  it.effect(
    "tails that start while core shuts down end by interruption, wherever the shutdown has got to when they start",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const scope = yield* Scope.make();
        const core = yield* Layer.buildWithScope(probe({ database: file, plugins: held }), scope);
        let closed = false;
        const tails: Array<Fiber.Fiber<void>> = [];
        const starting = yield* Effect.forkChild(
          Effect.whileLoop({
            while: () => !closed,
            body: () =>
              Effect.forkDetach(Stream.runDrain(Transcript.tail(Seq.make(0), { session: s1 })), {
                startImmediately: true,
              }).pipe(Effect.tap(Effect.yieldNow)),
            step: (tail) => tails.push(tail),
          }).pipe(Effect.provideContext(core)),
          { startImmediately: true },
        );
        // Shutdown yields after every operation, so a tail starts between each two of them.
        yield* Scope.close(scope, Exit.void).pipe(
          Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
        );
        closed = true;
        yield* Fiber.join(starting);
        const exits = yield* Effect.forEach(tails, Fiber.await);
        expect(exits.filter((exit) => !endedByInterruption(exit))).toStrictEqual([]);
      }),
  );

  it.effect(
    "tails that ended hold no memory: 2000 more of them, half stopped after one row and half interrupted while waiting, leave the live heap as it was",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const growth = yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/w" });
            yield* Sessions.send(s1, input("N1", "Hi"));
            const round = Effect.repeat(
              Effect.gen(function* () {
                yield* Stream.runDrain(Stream.take(Transcript.tail(Seq.make(0)), 1));
                const waiting = yield* Effect.forkChild(
                  Stream.runDrain(Transcript.tail(Seq.make(0), { session: s1 })),
                  { startImmediately: true },
                );
                yield* Fiber.interrupt(waiting);
              }),
              { times: 999 },
            );
            yield* round;
            const before = liveObjects();
            yield* round;
            return liveObjects() - before;
          }),
        );
        expect(growth).toBeLessThan(1000);
      }),
  );

  it.effect(
    "tails stopped while their read waits for a pico.db transaction hold no memory, wherever the scheduler stops them: 4000 more of them leave the live heap as it was",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const growth = yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/w" });
            const commit = yield* heldAt(2);
            const sending = yield* Effect.forkChild(
              commit.hold(Sessions.send(s1, input("N1", "Print a test page."))),
              { startImmediately: true },
            );
            yield* commit.reached;
            // A fiber yields after MaxOpsBeforeYield operations, so each budget stops the tail at
            // another point of its first pull.
            const round = Effect.repeat(
              Effect.forEach(
                Array.from({ length: 100 }, (_, index) => index + 1),
                (budget) =>
                  Effect.gen(function* () {
                    const reading = yield* Effect.forkChild(
                      Stream.runDrain(Transcript.tail(Seq.make(0))).pipe(
                        Effect.provideService(Scheduler.MaxOpsBeforeYield, budget),
                      ),
                      { startImmediately: true },
                    );
                    yield* Fiber.interrupt(reading);
                  }),
                { discard: true },
              ),
              { times: 39 },
            );
            yield* round;
            const before = liveObjects();
            yield* round;
            const growth = liveObjects() - before;
            yield* commit.release;
            yield* Fiber.join(sending);
            return growth;
          }),
        );
        expect(growth).toBeLessThan(1000);
      }),
  );
});
