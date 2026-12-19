import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  breakingTranscript,
  create,
  heldTranscript,
  indexed,
  makeHold,
  read,
  S1,
  S2,
  search,
  seqsOf,
  user,
  withHistory,
  withoutHistory,
  write,
} from "../test/history.ts";

const tempDir = FileSystem.FileSystem.pipe(Effect.flatMap((fs) => fs.makeTempDirectoryScoped()));

const kestrels = Effect.map(search({ query: "kestrel", order: "newest", limit: 50 }), (found) =>
  found.hits.map(({ session, seq }) => ({ session, seq })),
);

describe("pico/history catches up after a restart", () => {
  it.effect(
    "finds the messages written while it was off, in a session it knew and after the first 250 entries of a new one, once each",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [first] = yield* withoutHistory(
          Effect.andThen(create(S1), write(S1, [user("kestrel one")])),
          dir,
        );
        const second = yield* withHistory(
          Effect.gen(function* () {
            const [seq] = yield* write(S1, [user("kestrel two")]);
            yield* indexed(S1, seq);
            return seq;
          }),
          { dir },
        );
        const { third, fourth } = yield* withoutHistory(
          Effect.gen(function* () {
            const [third] = yield* write(S1, [user("kestrel three")]);
            yield* create(S2);
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S2,
              entries: [
                user("filler 0"),
                ...Array.from({ length: 249 }, (_, i) => user(`filler ${i + 1}`)),
              ],
            });
            const [fourth] = yield* write(S2, [user("kestrel four")]);
            return { third: third, fourth: fourth };
          }),
          dir,
        );
        const found = yield* withHistory(
          Effect.gen(function* () {
            yield* indexed(S1, third);
            yield* indexed(S2, fourth);
            return yield* kestrels;
          }),
          { dir },
        );
        expect(found).toEqual([
          { session: S2, seq: fourth },
          { session: S1, seq: third },
          { session: S1, seq: second },
          { session: S1, seq: first },
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("indexes each message once when it reads the whole transcript again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seqs = yield* withoutHistory(
        Effect.andThen(create(S1), write(S1, [user("kestrel one"), user("kestrel two")])),
        dir,
      );
      const twice = yield* Effect.forEach([1, 2], () =>
        withHistory(Effect.andThen(indexed(S1, seqs[1]), search({ query: "kestrel" })), {
          dir,
        }),
      );
      for (const found of twice) {
        expect(found.hits.map(({ seq }) => seq).toSorted((x, y) => x - y)).toEqual(seqs);
        expect(found.text.split("\n")[0]).toMatch(/^Matches 1-2 of 2,/u);
      }
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "says that matches and messages may be missing while it catches up, and stops once it has",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [one, two] = yield* withoutHistory(
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            const [one] = yield* write(S1, [user("kestrel one")]);
            const [two] = yield* write(S2, [user("kestrel two")]);
            return [one, two] as const;
          }),
          dir,
        );
        const hold = yield* makeHold;
        // The catch-up's first read of S2: it pages with where and no order, unlike pico/loop's reads.
        yield* Ref.set(
          hold.armed,
          (action, input) =>
            action === "read" &&
            typeof input === "object" &&
            input !== null &&
            "session" in input &&
            input.session === S2 &&
            "where" in input &&
            !("order" in input),
        );
        const answers = () =>
          Effect.all({
            kestrel: search({ query: "kestrel" }),
            two: search({ query: "kestrel two" }),
            read: read({ session: S2 }),
          });
        const seen = yield* withHistory(
          Effect.gen(function* () {
            yield* Deferred.await(hold.entered);
            const during = yield* answers();
            yield* Deferred.succeed(hold.release, undefined);
            yield* indexed(S2, two);
            return { during, after: yield* answers() };
          }),
          { dir, transcript: heldTranscript(hold) },
        );
        const firstLines = ({ kestrel, two, read }: typeof seen.during) => ({
          kestrel: kestrel.text.split("\n")[0],
          two: two.text,
          read: read.text.split("\n")[0],
        });
        expect(seqsOf(seen.during.kestrel)).toEqual([one]);
        expect(firstLines(seen.during)).toEqual({
          kestrel:
            "Matches 1-1 of 1, best first. Matches may be missing because messages are still being indexed; search again shortly. history_read {session, around: seq} shows a match in its conversation.",
          two: "No match. Matches may be missing because messages are still being indexed; search again shortly.",
          read: "No messages. Messages may be missing because they are still being indexed; read again shortly.",
        });
        expect(seqsOf(seen.after.kestrel).toSorted((a, b) => a - b)).toEqual([one, two]);
        expect(firstLines(seen.after)).toEqual({
          kestrel:
            "Matches 1-2 of 2, best first. history_read {session, around: seq} shows a match in its conversation.",
          two: expect.stringMatching(/^Matches 1-1 of 1, best first\. history_read /u),
          read: "1 message, newest first.",
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "says that matches may be missing while it waits to index again after a failure, and stops once it has caught up",
    () =>
      Effect.gen(function* () {
        const fail = yield* Deferred.make<void>();
        const lines = yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            const [one] = yield* write(S1, [user("kestrel one")]);
            yield* indexed(S1, one);
            const before = yield* search({ query: "kestrel" });
            yield* Deferred.succeed(fail, undefined);
            let during = before;
            for (let turn = 0; turn < 20_000 && during.text === before.text; turn++) {
              yield* Effect.yieldNow;
              during = yield* search({ query: "kestrel" });
            }
            yield* TestClock.adjust(Duration.seconds(5));
            const [two] = yield* write(S1, [user("kestrel two")]);
            yield* indexed(S1, two);
            const after = yield* search({ query: "kestrel" });
            return [before, during, after].map(({ text }) => text.split("\n")[0]);
          }),
          { transcript: breakingTranscript(fail) },
        );
        expect(lines).toEqual([
          "Matches 1-1 of 1, best first. history_read {session, around: seq} shows a match in its conversation.",
          "Matches 1-1 of 1, best first. Matches may be missing because messages are still being indexed; search again shortly. history_read {session, around: seq} shows a match in its conversation.",
          "Matches 1-2 of 2, best first. history_read {session, around: seq} shows a match in its conversation.",
        ]);
      }),
  );
});
