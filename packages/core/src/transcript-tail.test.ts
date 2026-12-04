import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import * as Stream from "effect/Stream";
import { type Entry, Seq, type SessionId, Sessions, Transcript } from "@pico/plugin-api";
import { transcriptIn } from "../test/file.ts";
import { input, inputEntry, sessionId, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import { held } from "../test/scripted.ts";
import { libraryIn, liveObjects, seqsOf, settle } from "../test/tails.ts";

const withCore = <A, E>(file: string, body: Effect.Effect<A, E, Sessions | Transcript>) =>
  Effect.provide(body, probe({ database: file, plugins: held }));

const taken = (stream: Stream.Stream<Entry, never, Transcript>, count: number) =>
  Stream.runCollect(Stream.take(stream, count));

const lastSeq = (session: SessionId) =>
  Effect.map(Transcript.read(session), (entries) => entries.at(-1)?.seq ?? Seq.make(0));

describe("Transcript.tail", () => {
  it.effect.each([1, 3, 2048])(
    "gives a global and a session tail the rows already in pico.db, then every new row, each once and in seq order, while four fibers send to three sessions (a fiber yields after %i ops)",
    (ops) =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [a, b, c] = [sessionId("A"), sessionId("B"), sessionId("C")];
        const sessions = [a, b, c];
        const to = (n: number) => (n % 3 === 0 ? a : n % 3 === 1 ? b : c);
        const [global, ofB] = yield* withCore(
          file,
          Effect.gen(function* () {
            for (const session of sessions) yield* Sessions.create({ id: session, cwd: "/w" });
            for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8])
              yield* Sessions.send(to(n), input(`P${n}`, "Before the tails"));
            const [, global, ofB] = yield* Effect.all(
              [
                Effect.forEach(
                  Array.from({ length: 60 }, (_, n) => n),
                  (n) => Sessions.send(to(n), input(`R${n}`, "While the tails read")),
                  { concurrency: 4, discard: true },
                ),
                taken(Transcript.tail(Seq.make(0)), 72),
                taken(Transcript.tail(Seq.make(0), { session: b }), 24),
              ],
              { concurrency: "unbounded" },
            ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, ops));
            return [global, ofB];
          }),
        );
        const library = libraryIn(file, sessions);
        expect(library).toHaveLength(72);
        expect(global).toStrictEqual(library);
        expect(transcriptIn(file, b)).toHaveLength(24);
        expect(ofB).toStrictEqual(transcriptIn(file, b));
      }),
  );

  it.effect(
    "gives a tail that has read every row the one row sent next, and nothing more is sent",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const s1 = sessionId("S1");
        const [got, sent] = yield* withCore(
          file,
          Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/w" });
            yield* Sessions.send(s1, input("N1", "Is the printer on?"));
            const reader = yield* Effect.forkChild(taken(Transcript.tail(yield* lastSeq(s1)), 1), {
              startImmediately: true,
            });
            const sent = yield* Sessions.send(s1, input("N2", "It is on now."));
            return [yield* Fiber.join(reader), sent] as const;
          }),
        );
        expect(got).toStrictEqual([inputEntry(sent, s1, 0, "N2", "It is on now.")]);
      }),
  );

  it.effect("starts after `after`: rows at or below it never arrive", () =>
    Effect.gen(function* () {
      const file = yield* tempFile;
      const s1 = sessionId("S1");
      const [fromRunStart, fromNewest, sent] = yield* withCore(
        file,
        Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/w" });
          yield* Sessions.send(s1, input("N1", "One"));
          const runStart = yield* lastSeq(s1);
          yield* Sessions.send(s1, input("N2", "Two"));
          const newest = yield* Sessions.send(s1, input("N3", "Three"));
          const fromRunStart = yield* taken(Transcript.tail(runStart), 2);
          const reader = yield* Effect.forkChild(taken(Transcript.tail(newest), 1), {
            startImmediately: true,
          });
          const sent = yield* Sessions.send(s1, input("N4", "Four"));
          return [fromRunStart, yield* Fiber.join(reader), sent] as const;
        }),
      );
      const [, , two, three] = transcriptIn(file, s1);
      expect([two, three]).toStrictEqual([
        inputEntry(two?.seq ?? Seq.make(0), s1, 0, "N2", "Two"),
        inputEntry(three?.seq ?? Seq.make(0), s1, 0, "N3", "Three"),
      ]);
      expect(fromRunStart).toStrictEqual([two, three]);
      expect(fromNewest).toStrictEqual([inputEntry(sent, s1, 0, "N4", "Four")]);
    }),
  );

  it.effect(
    "of a session gets only that session's rows, even when the session did not exist when the tail started",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [a, b] = [sessionId("A"), sessionId("B")];
        const ofB = yield* withCore(
          file,
          Effect.gen(function* () {
            const reader = yield* Effect.forkChild(
              taken(Transcript.tail(Seq.make(0), { session: b }), 3),
              { startImmediately: true },
            );
            yield* Sessions.create({ id: a, cwd: "/w/a" });
            yield* Sessions.create({ id: b, cwd: "/w/b" });
            yield* Sessions.send(a, input("N1", "For A"));
            yield* Sessions.send(b, input("N1", "For B"));
            yield* Sessions.send(a, input("N2", "For A again"));
            yield* Sessions.send(b, input("N2", "For B again"));
            return yield* Fiber.join(reader);
          }),
        );
        const [first, runStart, second] = transcriptIn(file, b);
        expect(ofB).toStrictEqual([first, runStart, second]);
        expect(ofB.map((entry) => entry.session)).toStrictEqual([b, b, b]);
        expect(ofB.map((entry) => entry.kind)).toStrictEqual(["input", "run-start", "input"]);
      }),
  );

  it.effect(
    "gives a tail that read every row and then paused while 1000 rows were sent every one of them in order, and holds none of them while paused",
    () =>
      Effect.gen(function* () {
        const file = yield* tempFile;
        const [s1, s2] = [sessionId("S1"), sessionId("S2")];
        const rows = Array.from({ length: 1000 }, (_, n) => n + 1);
        const sendRows = (session: SessionId, prefix: string) =>
          Effect.forEach(rows, (n) => Sessions.send(session, input(`${prefix}${n}`, `Row ${n}`)));
        const result = yield* withCore(
          file,
          Effect.scoped(
            Effect.gen(function* () {
              for (const session of [s1, s2]) {
                yield* Sessions.create({ id: session, cwd: "/w" });
                yield* sendRows(session, "W");
              }
              const beforeNewest = yield* Effect.map(
                Transcript.read(s1),
                (entries) => entries.at(-2)?.seq ?? Seq.make(0),
              );
              const pull = yield* Stream.toPull(Transcript.tail(beforeNewest, { session: s1 }));
              const caughtUp = yield* pull;
              let mark = liveObjects();
              yield* sendRows(s2, "B");
              yield* settle;
              const otherSession = liveObjects() - mark;
              mark = liveObjects();
              const sent = yield* sendRows(s1, "N");
              yield* settle;
              const paused = liveObjects() - mark;
              const got: Array<Entry> = [];
              while (got.length < sent.length) got.push(...(yield* pull));
              return { caughtUp, sent, got, held: paused - otherSession };
            }),
          ),
        );
        expect(result.caughtUp).toHaveLength(1);
        expect(seqsOf(result.got)).toStrictEqual(result.sent);
        expect([...result.caughtUp, ...result.got]).toStrictEqual(
          transcriptIn(file, s1).slice(-1001),
        );
        expect(result.held).toBeLessThan(1000);
      }),
  );
});
