import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import {
  type Entry,
  InputConflict,
  ParentNotFound,
  Seq,
  SessionExists,
  SessionNotFound,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { t0, sessionId, input, inputEntry, inputsOf, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import { held } from "../test/scripted.ts";

const contract = (name: string, layer: Layer.Layer<Sessions | Transcript, unknown>) =>
  describe(name, () => {
    const test = <A, E>(title: string, body: Effect.Effect<A, E, Sessions | Transcript>) =>
      it.effect(title, () => Effect.provide(body, layer));

    test(
      "sent inputs read back as input entries in seq order, at the Clock's time of the send",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/home/ada/.pico/work/S1" });
        yield* TestClock.setTime(t0);
        const first = yield* Sessions.send(s1, input("N1", "The office printer stopped. Why?"));
        yield* TestClock.adjust("2 seconds");
        const second = yield* Sessions.send(s1, input("N2", "Here is its admin page."));
        expect(second).toBeGreaterThan(first);
        expect(inputsOf(yield* Transcript.read(s1))).toStrictEqual([
          inputEntry(first, s1, t0, "N1", "The office printer stopped. Why?"),
          inputEntry(second, s1, t0 + 2000, "N2", "Here is its admin page."),
        ]);
      }),
    );

    test(
      "a created session exists, and one never created or since deleted does not",
      Effect.gen(function* () {
        yield* Sessions.create({ id: sessionId("S1"), cwd: "/work/S1" });
        expect(yield* Sessions.exists(sessionId("S1"))).toBe(true);
        expect(yield* Sessions.exists(sessionId("S2"))).toBe(false);
        yield* Sessions.delete(sessionId("S1"));
        expect(yield* Sessions.exists(sessionId("S1"))).toBe(false);
      }),
    );

    test(
      "creating a session whose id exists fails with SessionExists and keeps the first session's entries",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const sent = yield* Sessions.send(s1, input("N1", "Hi"));
        expect(yield* Effect.flip(Sessions.create({ id: s1, cwd: "/work/other" }))).toStrictEqual(
          new SessionExists({ session: s1 }),
        );
        expect(inputsOf(yield* Transcript.read(s1))).toStrictEqual([
          inputEntry(sent, s1, 0, "N1", "Hi"),
        ]);
      }),
    );

    test(
      "creating a session again with its parent and cwd succeeds and keeps it as it was, while another parent or cwd fails with SessionExists",
      Effect.gen(function* () {
        const [root, other, child] = [sessionId("R"), sessionId("X"), sessionId("R1")];
        yield* Sessions.create({ id: root, cwd: "/w/r" });
        yield* Sessions.create({ id: other, cwd: "/w/x" });
        yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
        const sent = yield* Sessions.send(child, input("N1", "Hi"));
        yield* Sessions.create({ id: root, cwd: "/w/r" });
        yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
        expect(inputsOf(yield* Transcript.read(child))).toStrictEqual([
          inputEntry(sent, child, 0, "N1", "Hi"),
        ]);
        const clashes = [
          { id: child, parent: root, cwd: "/w/other" },
          { id: child, parent: other, cwd: "/w/r1" },
          { id: child, cwd: "/w/r1" },
          { id: root, parent: other, cwd: "/w/r" },
        ];
        for (const clash of clashes)
          expect(yield* Effect.flip(Sessions.create(clash))).toStrictEqual(
            new SessionExists({ session: clash.id }),
          );
        expect(inputsOf(yield* Transcript.read(child))).toStrictEqual([
          inputEntry(sent, child, 0, "N1", "Hi"),
        ]);
      }),
    );

    test(
      "two creates of one id at once create it once and fail the other with SessionExists, even when their fibers yield after every step",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        const outcomes = yield* Effect.forEach(
          ["/work/one", "/work/two"],
          (cwd) =>
            Effect.match(Sessions.create({ id: s1, cwd }), {
              onFailure: (error) => error,
              onSuccess: () => "created" as const,
            }),
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(outcomes.filter((outcome) => outcome === "created")).toHaveLength(1);
        expect(outcomes.filter((outcome) => outcome !== "created")).toStrictEqual([
          new SessionExists({ session: s1 }),
        ]);
        expect(yield* Sessions.exists(s1)).toBe(true);
      }),
    );

    test(
      "creating a session under a parent that does not exist fails with ParentNotFound and creates nothing",
      Effect.gen(function* () {
        const [child, missing] = [sessionId("C1"), sessionId("P1")];
        expect(
          yield* Effect.flip(Sessions.create({ id: child, parent: missing, cwd: "/work/C1" })),
        ).toStrictEqual(new ParentNotFound({ session: child, parent: missing }));
        expect(yield* Sessions.exists(child)).toBe(false);
      }),
    );

    test(
      "sending to a session that was never created fails with SessionNotFound and writes nothing",
      Effect.gen(function* () {
        const missing = sessionId("G");
        expect(yield* Effect.flip(Sessions.send(missing, input("N1", "Hi")))).toStrictEqual(
          new SessionNotFound({ session: missing }),
        );
        expect(yield* Transcript.read(missing)).toStrictEqual([]);
      }),
    );

    test(
      "sending to a session after it is deleted fails with SessionNotFound",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Hi"));
        yield* Sessions.delete(s1);
        expect(yield* Effect.flip(Sessions.send(s1, input("N2", "Hi again")))).toStrictEqual(
          new SessionNotFound({ session: s1 }),
        );
      }),
    );

    test(
      "seq increases strictly across sessions",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const first = yield* Sessions.send(a, input("N1", "Hi"));
        const second = yield* Sessions.send(b, input("N1", "Hi"));
        const third = yield* Sessions.send(a, input("N2", "Hi again"));
        expect(second).toBeGreaterThan(first);
        expect(third).toBeGreaterThan(second);
      }),
    );

    test(
      "seq is not reused after deleting the session that holds the newest entries",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        yield* Sessions.send(a, input("N1", "Hi"));
        const newest = yield* Sessions.send(b, input("N1", "Hi"));
        yield* Sessions.delete(b);
        expect(yield* Sessions.send(a, input("N2", "Hi again"))).toBeGreaterThan(newest);
      }),
    );

    test(
      "an input whose id the session already has returns the first seq and adds nothing when its text is the same, and fails with InputConflict otherwise",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const first = yield* Sessions.send(s1, input("N1", "Why is it offline?"));
        const again = yield* Sessions.send(s1, input("N1", "Why is it offline?"));
        const conflict = yield* Effect.flip(Sessions.send(s1, input("N1", "Different text")));
        const other = yield* Sessions.send(s1, input("N2", "Why is it offline?"));
        expect(again).toBe(first);
        expect(conflict).toStrictEqual(
          new InputConflict({ session: s1, input: input("N1", "Different text").id }),
        );
        expect(other).toBeGreaterThan(first);
        expect(inputsOf(yield* Transcript.read(s1))).toStrictEqual([
          inputEntry(first, s1, 0, "N1", "Why is it offline?"),
          inputEntry(other, s1, 0, "N2", "Why is it offline?"),
        ]);
      }),
    );

    test(
      "two sends of one input at once write it once, even when their fibers yield after every step",
      Effect.gen(function* () {
        const s1 = sessionId("S1");
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const [first, second] = yield* Effect.all(
          [
            Sessions.send(s1, input("N1", "Is the printer back?")),
            Sessions.send(s1, input("N1", "Is the printer back?")),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        expect(second).toBe(first);
        expect(inputsOf(yield* Transcript.read(s1)).map((entry) => entry.seq)).toStrictEqual([
          first,
        ]);
      }),
    );

    test(
      "an input id another session already has is a new input in this session",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const inA = yield* Sessions.send(a, input("N1", "Hi"));
        const inB = yield* Sessions.send(b, input("N1", "Hi"));
        expect(inB).toBeGreaterThan(inA);
        expect(inputsOf(yield* Transcript.read(b)).map((entry) => entry.seq)).toStrictEqual([inB]);
      }),
    );

    test(
      "read returns the entries after a seq, before a seq, or between the two, up to a limit taken from the end its order names",
      Effect.gen(function* () {
        const [a, b] = [sessionId("A"), sessionId("B")];
        yield* Sessions.create({ id: a, cwd: "/w/a" });
        yield* Sessions.create({ id: b, cwd: "/w/b" });
        const sendToBoth = Effect.fnUntraced(function* (tag: string) {
          const seq = yield* Sessions.send(a, input(tag, "Hi"));
          yield* Sessions.send(b, input(tag, "Hi"));
          return inputEntry(seq, a, 0, tag, "Hi");
        });
        const first = yield* sendToBoth("N1");
        const second = yield* sendToBoth("N2");
        const third = yield* sendToBoth("N3");
        const fourth = yield* sendToBoth("N4");
        const fifth = yield* sendToBoth("N5");
        const runStart: Entry = {
          seq: Seq.make(first.seq + 1),
          session: a,
          at: 0,
          kind: "run-start",
          data: {},
        };
        expect(yield* Transcript.read(a)).toStrictEqual([
          first,
          runStart,
          second,
          third,
          fourth,
          fifth,
        ]);
        expect(yield* Transcript.read(a, { order: "asc", after: second.seq })).toStrictEqual([
          third,
          fourth,
          fifth,
        ]);
        expect(yield* Transcript.read(a, { order: "asc", limit: 2 })).toStrictEqual([
          first,
          runStart,
        ]);
        expect(
          yield* Transcript.read(a, { order: "asc", after: first.seq, limit: 2 }),
        ).toStrictEqual([runStart, second]);
        expect(yield* Transcript.read(a, { order: "asc", after: fifth.seq })).toStrictEqual([]);
        expect(yield* Transcript.read(a, { order: "desc", limit: 2 })).toStrictEqual([
          fifth,
          fourth,
        ]);
        expect(
          yield* Transcript.read(a, { order: "desc", before: fourth.seq, limit: 2 }),
        ).toStrictEqual([third, second]);
        expect(yield* Transcript.read(a, { order: "desc" })).toStrictEqual([
          fifth,
          fourth,
          third,
          second,
          runStart,
          first,
        ]);
        expect(yield* Transcript.read(a, { order: "asc", before: second.seq })).toStrictEqual([
          first,
          runStart,
        ]);
        expect(
          yield* Transcript.read(a, { order: "asc", after: first.seq, before: fourth.seq }),
        ).toStrictEqual([runStart, second, third]);
        expect(
          yield* Transcript.read(a, {
            order: "desc",
            after: first.seq,
            before: fourth.seq,
            limit: 2,
          }),
        ).toStrictEqual([third, second]);
        expect(
          yield* Transcript.read(a, { order: "asc", after: third.seq, before: third.seq }),
        ).toStrictEqual([]);
      }),
    );

    test(
      "reading a session that does not exist returns no entries",
      Effect.gen(function* () {
        expect(yield* Transcript.read(sessionId("G"))).toStrictEqual([]);
      }),
    );

    test(
      "deleting a session removes it, its descendants and their entries, and no other session",
      Effect.gen(function* () {
        const root = sessionId("R");
        const child = sessionId("R1");
        const grandchild = sessionId("R11");
        const other = sessionId("X");
        yield* Sessions.create({ id: root, cwd: "/w/r" });
        yield* Sessions.create({ id: child, parent: root, cwd: "/w/r1" });
        yield* Sessions.create({ id: grandchild, parent: child, cwd: "/w/r11" });
        yield* Sessions.create({ id: other, cwd: "/w/o" });
        for (const session of [root, child, grandchild, other]) {
          yield* Sessions.send(session, input("N1", "Hi"));
        }
        const kept = yield* Transcript.read(other);
        yield* Sessions.delete(root);
        for (const session of [root, child, grandchild]) {
          expect(yield* Sessions.exists(session)).toBe(false);
          expect(yield* Transcript.read(session)).toStrictEqual([]);
        }
        expect(yield* Sessions.exists(other)).toBe(true);
        expect(yield* Transcript.read(other)).toStrictEqual(kept);
        yield* Sessions.delete(sessionId("G"));
        expect(yield* Transcript.read(other)).toStrictEqual(kept);
      }),
    );
  });

contract(
  "Core.layer over a pico.db file",
  Layer.unwrap(Effect.map(tempFile, (database) => probe({ database, plugins: held }))),
);
