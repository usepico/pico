import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ImageHash } from "@usepico/images/api";
import { drawn, photo, plain } from "@usepico/images/testing";
import {
  add,
  createArchived,
  failureOf,
  kept,
  noSession,
  read,
  remove,
  removeFile,
  S1,
  S2,
  S3,
  tempDir,
  withImages,
  writeBytes,
} from "../test/images.ts";

describe("the files of pico/images", () => {
  it.effect(
    "hold an image once per session, also when it is added twice at the same time or a crash left it half written",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        const { hash, refs } = yield* withImages(
          dir,
          Effect.gen(function* () {
            const { hash } = yield* add(S1, png);
            const file = `${dir}/images/${S1}/${hash}`;
            yield* removeFile(file);
            yield* writeBytes(`${file}.partial`, png.subarray(0, 20));
            const both = yield* Effect.all([add(S1, png), add(S1, png)], { concurrency: 2 });
            return { hash, refs: [...both, yield* add(S1, png), yield* add(S2, png)] };
          }),
        );
        expect(refs.map(({ session, hash }) => [session, hash])).toStrictEqual([
          [S1, hash],
          [S1, hash],
          [S1, hash],
          [S2, hash],
        ]);
        expect(yield* kept(dir)).toStrictEqual([S1, `${S1}/${hash}`, S2, `${S2}/${hash}`]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "go when their session is deleted, while another session keeps its own, and a session without any is deleted too",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        const { answers, hash } = yield* withImages(
          dir,
          Effect.gen(function* () {
            yield* createArchived(S1);
            yield* add(S1, png);
            const { hash } = yield* add(S2, png);
            const first = yield* remove(S1);
            yield* createArchived(S3);
            return { answers: [first, yield* remove(S3)], hash };
          }),
        );
        expect(answers).toStrictEqual([{ _tag: "Deleted" }, { _tag: "Deleted" }]);
        expect(yield* kept(dir)).toStrictEqual([S2, `${S2}/${hash}`]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stay gone when an add still at work outlives the delete, and a new session keeps images",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const large = yield* drawn(photo(1700, 600));
        const small = yield* drawn(plain(40, 30));
        const { left, hash, refused } = yield* withImages(
          dir,
          Effect.gen(function* () {
            yield* createArchived(S1);
            const late = yield* Effect.forkChild(failureOf(add(S1, large)));
            yield* Effect.repeat(Effect.yieldNow, { times: 100 });
            yield* remove(S1);
            const refused = yield* Fiber.join(late);
            const left = yield* kept(dir);
            yield* createArchived(S3);
            return { left, refused, hash: (yield* add(S3, small)).hash };
          }),
        );
        expect(refused).toBe(noSession(S1));
        expect(left).toStrictEqual([]);
        expect(yield* kept(dir)).toStrictEqual([S3, `${S3}/${hash}`]);
      }).pipe(Effect.scoped),
  );

  it.effect("fail to read with one message when a file is missing or damaged", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const png = yield* drawn(plain(40, 30));
      const seen = yield* withImages(
        dir,
        Effect.gen(function* () {
          const { hash } = yield* add(S1, png);
          const failure = failureOf(read({ session: S1, hash }));
          yield* writeBytes(`${dir}/images/${S1}/${hash}`, png.subarray(0, 40));
          const damaged = yield* failure;
          yield* removeFile(`${dir}/images/${S1}/${hash}`);
          return [damaged, yield* failure];
        }),
      );
      expect(seen).toStrictEqual([
        "the image file is missing or damaged",
        "the image file is missing or damaged",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("are reached by a sha256 in hex and no other path", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* withImages(
        dir,
        Effect.forEach(["../secret.png", "A".repeat(64), "a".repeat(63)], (hash) =>
          failureOf(read({ session: S1, hash: ImageHash.make(hash, { disableChecks: true }) })),
        ),
      );
      for (const message of seen) expect(message).toContain("a sha256 in lowercase hex");
    }).pipe(Effect.scoped),
  );
});
