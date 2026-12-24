import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { drawn, plain } from "@usepico/images/testing";
import {
  failureOf,
  kept,
  read,
  readFile,
  S1,
  tempDir,
  withImages,
  writeBytes,
} from "../test/images.ts";

describe("pico/images/read-file", () => {
  it.effect(
    "keeps the image of an absolute path for the session, whatever the file's name, and answers null for text, a directory, a missing file and a relative path",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        yield* writeBytes(`${dir}/shot`, png);
        yield* writeBytes(`${dir}/a.png`, new TextEncoder().encode("not an image\n"));
        const { answer, bytes, others } = yield* withImages(
          dir,
          Effect.gen(function* () {
            const answer = yield* readFile(`${dir}/shot`, S1);
            const others = yield* Effect.forEach(
              [
                `${dir}/a.png`,
                dir,
                `${dir}/gone.png`,
                `${"../".repeat(process.cwd().split("/").length)}${dir}/shot`,
              ],
              (path) => readFile(path, S1),
            );
            const [image = expect.fail("no image")] = answer?.images ?? [];
            return { answer, bytes: yield* read(image), others };
          }),
        );
        const hash = expect.any(String);
        expect(answer).toStrictEqual({
          text: "PNG image, 40x30",
          images: [{ session: S1, hash, mime: "image/png", width: 40, height: 30 }],
        });
        expect(bytes.mime).toBe("image/png");
        expect(others).toStrictEqual([null, null, null, null]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails naming the path and keeps nothing without a session and for a broken image",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(plain(40, 30));
        yield* writeBytes(`${dir}/shot.png`, png);
        yield* writeBytes(`${dir}/cut.png`, png.subarray(0, 40));
        const failures = yield* withImages(
          dir,
          Effect.all([
            failureOf(readFile(`${dir}/shot.png`)),
            failureOf(readFile(`${dir}/cut.png`, S1)),
          ]),
        );
        expect(failures).toStrictEqual([
          `${dir}/shot.png cannot be read as text: it is a PNG image.`,
          `${dir}/cut.png cannot be read as an image: the image could not be decoded.`,
        ]);
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
