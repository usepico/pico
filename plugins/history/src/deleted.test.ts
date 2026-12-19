import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import { Actions } from "@usepico/kernel-api";
import { Sqlite } from "@usepico/sqlite";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  failureOf,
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

const deleteSession = (session: typeof S1) =>
  Actions.call(TranscriptApi.actions.delete, { session });

// A read of the oldest entry of session, as pico/history asks whether a session was replaced.
const oldestOf = (session: typeof S1) => (action: string, input: unknown) =>
  action === "read" &&
  typeof input === "object" &&
  input !== null &&
  "session" in input &&
  input.session === session &&
  "limit" in input &&
  input.limit === 1;

describe("pico/history forgets deleted sessions", () => {
  it.effect(
    "answers no message of a session deleted while it runs, counts without them, and fails to read it",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          yield* create(S2);
          const [gone] = yield* write(S1, [user("the heron waits")]);
          const [kept] = yield* write(S2, [user("the heron flies")]);
          yield* indexed(S1, gone);
          yield* indexed(S2, kept);
          expect(yield* deleteSession(S1)).toEqual({ _tag: "Deleted" });
          const found = yield* search({ query: "heron" });
          expect(found.hits.map(({ session, seq }) => ({ session, seq }))).toEqual([
            { session: S2, seq: kept },
          ]);
          expect(found.text.split("\n")[0]).toMatch(/^Matches 1-1 of 1, best first\./u);
          expect(yield* failureOf(read({ session: S1 }))).toBe(`no session has the id ${S1}`);
        }),
      ),
  );

  it.effect(
    "forgets the messages of a deleted session whose id a new session took, in search and in read",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [old] = yield* write(S1, [user("the heron waits")]);
          yield* indexed(S1, old);
          yield* deleteSession(S1);
          yield* create(S1);
          yield* write(S1, [user("a new start")]);
          yield* create(S3);
          const [later] = yield* write(S3, [user("written after the new start")]);
          yield* indexed(S3, later);
          expect(yield* search({ query: "heron" })).toEqual({
            hits: [],
            more: false,
            total: 0,
            text: "No match.",
          });
          yield* create(S2);
          const [other] = yield* write(S2, [user("the heron flies")]);
          yield* indexed(S2, other);
          yield* deleteSession(S2);
          yield* create(S2);
          const shown = yield* read({ session: S2 });
          expect(shown.messages).toEqual([]);
        }),
      ),
  );

  it.effect(
    "drops at start the messages of a session deleted while it was off whose id a new session took, so a page without them counts without them",
    () =>
      Effect.gen(function* () {
        const dir = yield* FileSystem.FileSystem.pipe(
          Effect.flatMap((fs) => fs.makeTempDirectoryScoped()),
        );
        yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* write(S1, [user("the heron waits"), user("the heron sleeps")]);
            const [newest] = yield* write(S2, [user("the heron flies")]);
            yield* indexed(S2, newest);
          }),
          { dir },
        );
        yield* withoutHistory(Effect.asVoid(Effect.andThen(deleteSession(S1), create(S1))), dir);
        const found = yield* withHistory(
          Effect.gen(function* () {
            const [later] = yield* write(S2, [user("a later word")]);
            yield* indexed(S2, later);
            return yield* search({ query: "heron", order: "newest", limit: 1 });
          }),
          { dir },
        );
        expect(found.hits.map(({ session }) => session)).toEqual([S2]);
        expect(found.text.split("\n")[0]).toBe(
          "Matches 1-1 of 1, newest first. history_read {session, around: seq} shows a match in its conversation.",
        );
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "drops at start, before any search, the messages of a session deleted while it was off",
    () =>
      Effect.gen(function* () {
        const dir = yield* FileSystem.FileSystem.pipe(
          Effect.flatMap((fs) => fs.makeTempDirectoryScoped()),
        );
        yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* write(S1, [user("the heron waits")]);
            const [newest] = yield* write(S2, [user("the heron flies")]);
            yield* indexed(S2, newest);
          }),
          { dir },
        );
        yield* withoutHistory(Effect.asVoid(deleteSession(S1)), dir);
        yield* withHistory(
          Effect.gen(function* () {
            const [later] = yield* write(S2, [user("a later word")]);
            yield* indexed(S2, later);
          }),
          { dir },
        );
        const rows = yield* Effect.scoped(
          Effect.flatMap(Sqlite.open(`${dir}/history/index-1.db`, {}), (sql) =>
            Effect.orDie(sql<{ readonly session: string }>`SELECT DISTINCT session FROM messages`),
          ),
        );
        expect(rows.map(({ session }) => session)).toEqual([S2]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "keeps a forgotten session's words in neither index-1.db nor its -wal once a search answers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped();
        const secret = `QQ${crypto
          .randomUUID()
          .replaceAll(/[^a-f]/gu, "")
          .toUpperCase()}SECRET`;
        const files = [`${dir}/history/index-1.db`, `${dir}/history/index-1.db-wal`];
        const holding = (word: string) =>
          Effect.orDie(
            Effect.forEach(files, (file) =>
              Effect.map(fs.readFile(file), (bytes) =>
                new TextDecoder().decode(bytes).includes(word),
              ),
            ),
          );
        const found = yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            for (let at = 0; at < 3; at += 1) {
              const [kept] = yield* write(S2, [user(`the heron flies ${at}`)]);
              yield* indexed(S2, kept);
            }
            const [gone] = yield* write(S1, [user(`the heron hides ${secret}`)]);
            yield* indexed(S1, gone);
            const before = {
              text: (yield* holding(secret)).includes(true),
              word: (yield* holding(secret.toLowerCase())).includes(true),
            };
            yield* deleteSession(S1);
            yield* search({ query: "heron" });
            return {
              before,
              text: yield* holding(secret),
              word: yield* holding(secret.toLowerCase()),
            };
          }),
          { dir },
        );
        expect(found).toStrictEqual({
          before: { text: true, word: true },
          text: [false, false],
          word: [false, false],
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("truncates at start the -wal that a crash left, which may hold dropped text", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      const crashed = yield* fs.makeTempDirectoryScoped();
      const wal = (root: string) =>
        Effect.orDie(
          Effect.map(fs.stat(`${root}/history/index-1.db-wal`), ({ size }) => Number(size)),
        );
      const left = yield* withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const [said] = yield* write(S1, [user("the heron waits")]);
          yield* indexed(S1, said);
          yield* Effect.orDie(fs.copy(dir, crashed, { overwrite: true }));
          return yield* wal(crashed);
        }),
        { dir },
      );
      const atStart = yield* withHistory(wal(crashed), { dir: crashed });
      expect({ left: left > 0, atStart }).toEqual({ left: true, atStart: 0 });
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect("counts no match of a deleted session, also one past the page it answers", () =>
    withHistory(
      Effect.gen(function* () {
        yield* create(S1);
        yield* create(S2);
        const [gone] = yield* write(S1, [user("the heron waits")]);
        const [kept] = yield* write(S2, [user("the heron flies")]);
        yield* indexed(S1, gone);
        yield* indexed(S2, kept);
        yield* deleteSession(S1);
        const found = yield* search({ query: "heron", order: "newest", limit: 1 });
        expect(seqsOf(found)).toEqual([kept]);
        expect(found.more).toBe(false);
        expect(found.text.split("\n")[0]).toBe(
          "Matches 1-1 of 1, newest first. history_read {session, around: seq} shows a match in its conversation.",
        );
      }),
    ),
  );

  it.effect(
    "keeps a message of a new session indexed while it asks pico/transcript about the deleted session that had its id",
    () =>
      Effect.gen(function* () {
        const hold = yield* makeHold;
        const found = yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            const [old] = yield* write(S1, [user("the heron waits")]);
            yield* indexed(S1, old);
            yield* deleteSession(S1);
            yield* create(S1);
            yield* Ref.set(hold.armed, oldestOf(S1));
            const searching = yield* Effect.forkChild(search({ query: "heron" }));
            yield* Deferred.await(hold.entered);
            const [later] = yield* write(S1, [user("the heron returns")]);
            yield* indexed(S1, later);
            yield* Deferred.succeed(hold.release, undefined);
            yield* Fiber.join(searching);
            return { later, found: seqsOf(yield* search({ query: "heron" })) };
          }),
          { transcript: heldTranscript(hold) },
        );
        expect(found.found).toEqual([found.later]);
      }),
  );

  it.effect(
    "keeps the messages of a session indexed while it asks pico/transcript which sessions exist",
    () =>
      Effect.gen(function* () {
        const hold = yield* makeHold;
        const found = yield* withHistory(
          Effect.gen(function* () {
            yield* create(S1);
            const [first] = yield* write(S1, [user("the heron waits")]);
            yield* indexed(S1, first);
            yield* Ref.set(hold.armed, (action) => action === "list");
            const searching = yield* Effect.forkChild(search({ query: "heron" }));
            yield* Deferred.await(hold.entered);
            yield* create(S2);
            const [second] = yield* write(S2, [user("the heron flies")]);
            yield* indexed(S2, second);
            yield* Deferred.succeed(hold.release, undefined);
            yield* Fiber.join(searching);
            const seqs = seqsOf(yield* search({ query: "heron" })).toSorted((a, b) => a - b);
            return { seqs, expected: [first, second] };
          }),
          { transcript: heldTranscript(hold) },
        );
        expect(found.seqs).toEqual(found.expected);
      }),
  );
});
