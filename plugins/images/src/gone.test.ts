import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Hooks } from "@usepico/kernel-api";
import { drawn, plain } from "@usepico/images/testing";
import { LoopApi } from "@usepico/loop/api";
import {
  add,
  createArchived,
  failureOf,
  holdingLookup,
  kept,
  NEVER,
  noSession,
  read,
  readFile,
  remove,
  S1,
  S2,
  sha256,
  tempDir,
  withImages,
  writeBytes,
} from "../test/images.ts";

describe("an image for a session that is gone", () => {
  it.effect(
    "is refused for a deleted session and for one that never existed, keeping nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        const failures = yield* withImages(
          dir,
          Effect.gen(function* () {
            yield* createArchived(S1);
            yield* remove(S1);
            return [yield* failureOf(add(S1, png)), yield* failureOf(add(NEVER, png))];
          }),
        );
        expect(failures).toStrictEqual([noSession(S1), noSession(NEVER)]);
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused by an add that starts while the delete runs its handlers, before and after the one of pico/images, and no folder is left",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        const failures: Array<string> = [];
        const addsIn = (stage: "init" | "filter") =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (deleted) =>
              Effect.as(
                Effect.map(failureOf(add(deleted.session, png)), (message) =>
                  failures.push(`${stage}: ${message}`),
                ),
                deleted,
              ),
            { stage },
          );
        yield* withImages(
          dir,
          Effect.gen(function* () {
            yield* createArchived(S1);
            yield* remove(S1);
          }),
          Effect.andThen(addsIn("init"), addsIn("filter")),
        );
        expect(failures).toStrictEqual([`init: ${noSession(S1)}`, `filter: ${noSession(S1)}`]);
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused by an add whose session lookup was answered before the delete finished, and no folder is left",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const holding = holdingLookup(reached, release);
        const failure = yield* withImages(
          dir,
          Effect.gen(function* () {
            yield* createArchived(S1);
            yield* holding.arm;
            const late = yield* Effect.forkChild(failureOf(add(S1, png)));
            yield* Deferred.await(reached);
            yield* remove(S1);
            yield* Deferred.succeed(release, undefined);
            return yield* Fiber.join(late);
          }),
          undefined,
          holding.transcript,
        );
        expect(failure).toBe(noSession(S1));
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("makes read-file fail with the same reason and write nothing", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeBytes(`${dir}/shot.png`, yield* drawn(plain(40, 30)));
      const failure = yield* withImages(
        dir,
        Effect.gen(function* () {
          yield* createArchived(S1);
          yield* remove(S1);
          return yield* failureOf(readFile(`${dir}/shot.png`, S1));
        }),
      );
      expect(failure).toBe(`${dir}/shot.png cannot be read as an image: ${noSession(S1)}.`);
      expect(yield* kept(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("an image for a session that exists", () => {
  it.effect("is kept when the session is archived, and read back", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const png = yield* drawn(plain(40, 30));
      const seen = yield* withImages(
        dir,
        Effect.gen(function* () {
          yield* createArchived(S2);
          const { session, hash } = yield* add(S2, png);
          return { hash, ...(yield* read({ session, hash })) };
        }),
      );
      expect(seen.mime).toBe("image/png");
      expect(sha256(seen.data)).toBe(seen.hash);
    }).pipe(Effect.scoped),
  );
});
