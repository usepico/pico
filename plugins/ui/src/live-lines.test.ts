import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { type Entry, Seq, SessionId } from "@usepico/transcript/api";
import { Entries, Lines, View } from "@usepico/ui/client";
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
});
