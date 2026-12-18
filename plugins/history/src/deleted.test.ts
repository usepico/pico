import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  failureOf,
  indexed,
  read,
  S1,
  S2,
  S3,
  search,
  user,
  withHistory,
  withoutHistory,
  write,
} from "../test/history.ts";

const deleteSession = (session: typeof S1) =>
  Actions.call(TranscriptApi.actions.delete, { session });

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
    "drops at start a session deleted while it was off, so a page without its messages counts without them",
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
        yield* withoutHistory(Effect.asVoid(deleteSession(S1)), dir);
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
});
