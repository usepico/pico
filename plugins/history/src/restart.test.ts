import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  indexed,
  S1,
  S2,
  search,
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
});
