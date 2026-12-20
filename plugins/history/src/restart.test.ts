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
  S3,
  search,
  seqsOf,
  user,
  withHistory,
  withoutHistory,
  write,
} from "../test/history.ts";

const tempDir = FileSystem.FileSystem.pipe(Effect.flatMap((fs) => fs.makeTempDirectoryScoped()));

// A read of the catch-up: it pages with where and no order, unlike pico/loop's reads.
const catchUpRead = (input: unknown): input is { readonly session: string } =>
  typeof input === "object" && input !== null && "where" in input && !("order" in input);

const kestrels = Effect.map(search({ query: "kestrel", order: "newest", limit: 50 }), (found) => ({
  total: found.total,
  hits: found.hits.map(({ session, seq }) => ({ session, seq })),
}));

describe("pico/history catches up after a restart", () => {
  it.effect(
    "finds the messages written while it was off, in a session it knew and after the first 250 entries of a new one, once each, also when it reads them again",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* tempDir;
        const wal = Effect.orDie(fs.stat(`${dir}/history/index-1.db-wal`));
        const [first] = yield* withoutHistory(
          Effect.andThen(create(S1), write(S1, [user("kestrel one")])),
          dir,
        );
        const second = yield* withHistory(
          Effect.gen(function* () {
            yield* indexed(S1, first);
            const [seq] = yield* write(S1, [user("kestrel two")]);
            yield* indexed(S1, seq);
            return seq;
          }),
          { dir },
        );
        const { third, fourth, paged } = yield* withoutHistory(
          Effect.gen(function* () {
            const [third] = yield* write(S1, [user("kestrel three")]);
            yield* create(S2);
            yield* create(S3);
            const filled = yield* Actions.call(TranscriptApi.actions.write, {
              session: S2,
              entries: [
                user("filler 0"),
                ...Array.from({ length: 249 }, (_, i) => user(`filler ${i + 1}`)),
              ],
            });
            const [fourth] = yield* write(S2, [user("kestrel four")]);
            const paged = filled._tag === "Written" ? filled.seqs[199] : undefined;
            return { third: third, fourth: fourth, paged };
          }),
          dir,
        );
        const hold = yield* makeHold;
        const reads: Array<unknown> = [];
        yield* Ref.set(hold.armed, (_, input) => {
          if (catchUpRead(input)) reads.push(input);
          return false;
        });
        const found = yield* Effect.forEach([1, 2], () =>
          withHistory(
            Effect.gen(function* () {
              // S3 has no message, so reading it drops nothing.
              yield* Effect.repeat(read({ session: S3 }), {
                until: ({ text }) => !text.includes("still being indexed"),
              });
              const caughtUp = yield* wal;
              yield* indexed(S1, third);
              yield* indexed(S2, fourth);
              return { ...(yield* kestrels), wrote: (yield* wal).size !== caughtUp.size };
            }),
            { dir, transcript: heldTranscript(hold) },
          ),
        );
        const once = {
          total: 4,
          hits: [
            { session: S2, seq: fourth },
            { session: S1, seq: third },
            { session: S1, seq: second },
            { session: S1, seq: first },
          ],
          wrote: false,
        };
        expect(found).toEqual([once, once]);
        const catchUp = [
          { session: S1, after: second },
          { session: S2, after: second },
          { session: S2, after: paged },
          { session: S3, after: second },
        ];
        expect(reads).toMatchObject([...catchUp, ...catchUp]);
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
        // The catch-up's first read of S2.
        yield* Ref.set(
          hold.armed,
          (action, input) => action === "read" && catchUpRead(input) && input.session === S2,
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
