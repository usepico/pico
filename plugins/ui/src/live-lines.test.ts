import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as TestClock from "effect/testing/TestClock";
import { InputId } from "@usepico/loop/api";
import { type Entry, Seq, SessionId } from "@usepico/transcript/api";
import { Entries, lineAtom, Lines, View } from "@usepico/ui/client";
import { LinesLive, memoryDrafts } from "@usepico/ui/testing";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const entry = (seq: number, kind: string, data: unknown = {}, key?: string) =>
  ({ seq: Seq.make(seq), session, at: 0, kind, data, key: key ?? null }) as unknown as Entry;
const said = (seq: number, text: string) =>
  entry(seq, "input", { from: "test", text }, `id-${seq}`);

// A (2), an entry of another kind (5), B (7), a rewind that leaves B out, and B2 (10).
const log = [
  entry(1, "model"),
  said(2, "A"),
  entry(3, "run-end"),
  entry(5, "model"),
  said(7, "B"),
  entry(8, "run-end"),
  entry(9, "rewind", { after: 5 }),
  said(10, "B2"),
  entry(11, "run-end"),
];

// Entries that count how often a reader asks for the session, and send the log once.
const counting = () => {
  const asked = { n: 0 };
  const entries = Layer.succeed(
    Entries,
    Entries.of({
      of: () =>
        Stream.suspend(() => {
          asked.n += 1;
          return Stream.concat(Stream.succeed(log), Stream.never);
        }),
      latest: () => Stream.never,
      load: () => Stream.never,
    }),
  );
  const lines = LinesLive.pipe(Layer.provide(Layer.merge(entries, memoryDrafts())));
  return { asked, lines };
};

describe("the lines of a window", () => {
  it.effect(
    "are computed once for a session, however many readers it has, and all of them get the line the window turns to",
    () => {
      const { asked, lines: layer } = counting();
      return Effect.gen(function* () {
        const lines = yield* Lines;
        const readers = yield* Effect.forEach([1, 2, 3, 4], () =>
          Effect.forkChild(Stream.runHead(lines.of(session).pipe(Stream.drop(1))), {
            startImmediately: true,
          }),
        );
        yield* Effect.yieldNow;
        yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
        const shown = yield* Effect.forEach(readers, Fiber.join);
        expect(asked.n).toBe(1);
        expect(shown.map((one) => (one._tag === "Some" ? one.value.live : null))).toStrictEqual([
          false,
          false,
          false,
          false,
        ]);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.effect(
    "answers the entry before a message from the entries it holds, and none for a seq that is no message",
    () => {
      const { lines: layer } = counting();
      return Effect.gen(function* () {
        const lines = yield* Lines;
        const first = yield* Deferred.make<void>();
        yield* Effect.forkChild(
          Stream.runForEach(lines.of(session), () => Deferred.succeed(first, undefined)),
        );
        yield* Deferred.await(first);
        expect(yield* lines.before(session, Seq.make(7))).toBe(5);
        expect(yield* lines.before(session, Seq.make(3))).toBeUndefined();
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  // Entries a test sends by hand, and how many readers of the session are open.
  const driven = (first: ReadonlyArray<Entry>) =>
    Effect.gen(function* () {
      const held = yield* SubscriptionRef.make(first);
      const entries = Layer.succeed(
        Entries,
        Entries.of({
          of: () => SubscriptionRef.changes(held),
          latest: () => Stream.never,
          load: () => Stream.never,
        }),
      );
      return { held, layer: LinesLive.pipe(Layer.provide(Layer.merge(entries, memoryDrafts()))) };
    });

  it.effect(
    "shows a reader that comes after the last one left the version the window was turned to, as its first line",
    () =>
      Effect.gen(function* () {
        const { layer } = yield* driven(log);
        return yield* Effect.gen(function* () {
          const lines = yield* Lines;
          yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
          yield* Stream.runHead(lines.of(session));
          yield* TestClock.adjust("3 seconds");
          const first = yield* Stream.runHead(lines.of(session));
          expect(first._tag === "Some" ? first.value.live : null).toBe(false);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
  );

  it.effect("forgets the line and the entries of a session once no reader holds its line", () =>
    Effect.gen(function* () {
      const { layer } = yield* driven(log);
      return yield* Effect.gen(function* () {
        const lines = yield* Lines;
        yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
        yield* Stream.runHead(lines.of(session));
        expect((yield* lines.now(session)).entries.length).toBeGreaterThan(0);
        yield* TestClock.adjust("3 seconds");
        expect((yield* lines.now(session)).entries).toStrictEqual([]);
        expect(yield* lines.before(session, Seq.make(7))).toBeUndefined();
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stores the conversation when the window turns to a version that the conversation holds",
    () =>
      Effect.gen(function* () {
        const { held, layer } = yield* driven(log);
        return yield* Effect.gen(function* () {
          const lines = yield* Lines;
          const latest = yield* Effect.forkChild(
            Stream.runCollect(lines.of(session).pipe(Stream.take(3))),
            { startImmediately: true },
          );
          yield* Effect.yieldNow;
          // B2 (10) is on the conversation, so this turn is the conversation.
          yield* lines.turn(session, View.Version({ input: Seq.make(10) }));
          // Then C, after B2 is taken back: the window follows the conversation and shows C.
          yield* SubscriptionRef.update(held, (all) => [
            ...all,
            entry(12, "rewind", { after: 8 }),
            said(13, "B3"),
            entry(14, "run-end"),
          ]);
          const shown = yield* Fiber.join(latest);
          const last = shown.at(-1);
          expect(last?.live).toBe(true);
          expect(last?.entries.some(({ seq }) => seq === 13)).toBe(true);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns back to the conversation for a seq that the version on screen leaves out and the conversation holds, and for an entry that no view shows, a rewind entry",
    () => {
      const { lines: layer } = counting();
      return Effect.gen(function* () {
        const lines = yield* Lines;
        yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
        yield* Stream.runHead(lines.of(session));
        // B2 (10) is on the conversation, and the version of B does not show it.
        expect(yield* lines.reveal(session, Seq.make(10))).toBe(true);
        expect((yield* lines.now(session)).live).toBe(true);
        expect(yield* lines.reveal(session, Seq.make(9))).toBe(false);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.effect("ends the announcement of a turn when the window sends a message", () => {
    const { lines: layer } = counting();
    return Effect.gen(function* () {
      const lines = yield* Lines;
      yield* Stream.runHead(lines.of(session));
      yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
      expect((yield* lines.now(session)).announcement).toBe("Version 1 of 2");
      yield* lines.sent(session, InputId.make("01KDVDNAZ9GMVY4WD7SY5WW0X1"));
      expect((yield* lines.now(session)).announcement).toBeNull();
    }).pipe(Effect.provide(layer), Effect.scoped);
  });

  it.effect("turns to a version once the entries that hold the seq arrive", () =>
    Effect.gen(function* () {
      const { held, layer } = yield* driven([]);
      return yield* Effect.gen(function* () {
        const lines = yield* Lines;
        const revealing = yield* Effect.forkChild(lines.reveal(session, Seq.make(7)), {
          startImmediately: true,
        });
        yield* Effect.yieldNow;
        yield* SubscriptionRef.set(held, log);
        yield* Fiber.join(revealing);
        const shown = yield* Stream.runHead(
          lines.of(session).pipe(Stream.filter((line) => !line.live)),
        ).pipe(Effect.timeoutOption("1 second"));
        expect(shown._tag).toBe("Some");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sets the line of an attached registry in the task of a turn, and not only once the line stream has caught up",
    () =>
      Effect.gen(function* () {
        const { layer } = yield* driven(log);
        return yield* Effect.gen(function* () {
          const lines = yield* Lines;
          const registry = AtomRegistry.make();
          yield* lines.attach(registry);
          yield* Stream.runHead(lines.of(session));
          expect(registry.get(lineAtom(session))?.live).toBe(true);
          yield* lines.turn(session, View.Version({ input: Seq.make(7) }));
          const shown = registry.get(lineAtom(session));
          expect(shown?.live).toBe(false);
          expect(shown?.entries.some(({ seq }) => seq === 7)).toBe(true);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped),
  );
});
