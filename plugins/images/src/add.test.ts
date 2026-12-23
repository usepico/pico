import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  animatedPng,
  animatedWebp,
  cgbi,
  chunk,
  chunksOf,
  colours,
  type Drawing,
  drawn,
  gif,
  miscounted,
  misinflated,
  photo,
  pixelsOf,
  plain,
  quarters,
  turned,
} from "@usepico/images/testing";
import {
  add,
  failureOf,
  kept,
  read,
  readBytes,
  S1,
  sha256,
  tempDir,
  withImages,
} from "../test/images.ts";

const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];
const blue = [0, 0, 255, 255];
const white = [255, 255, 255, 255];
const limit = 500 * 1024;

// Adds the image to S1 and answers what add answered with the bytes read hands back.
const added = (data: Uint8Array) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    return yield* withImages(
      dir,
      Effect.gen(function* () {
        const answer = yield* add(S1, data);
        const { session, hash } = answer;
        const stored = yield* read({ session, hash });
        return { answer, stored };
      }),
    );
  });

// Noise, whose PNG is over 500 KB at this size, with the alpha given for one of its pixels.
const noise = (alpha: number, width = 600, height = 400): Drawing => {
  let seed = 7;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  return {
    width,
    height,
    pixel: (x, y) => [next(), next(), next(), x === 9 && y === 9 ? alpha : 255],
  };
};

describe("pico/images/add", () => {
  it.effect(
    "keeps the size and pixels of a PNG within both limits, in a file of its session's folder named after its sha256",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const truecolour = yield* drawn(quarters(400, 300));
        const png = yield* Effect.promise(() =>
          new Bun.Image(truecolour).png({ palette: true }).bytes(),
        );
        const { ref, seen } = yield* withImages(
          dir,
          Effect.gen(function* () {
            const ref = yield* add(S1, png);
            return { ref, seen: yield* read({ session: S1, hash: ref.hash }) };
          }),
        );
        const hash = sha256(seen.data);
        expect(ref).toStrictEqual({
          session: S1,
          hash,
          mime: "image/png",
          width: 400,
          height: 300,
        });
        expect(seen.mime).toBe("image/png");
        expect(Buffer.compare(pixelsOf(seen.data), pixelsOf(truecolour))).toBe(0);
        expect(yield* kept(dir)).toStrictEqual([S1, `${S1}/${hash}`]);
        expect(yield* readBytes(`${dir}/images/${S1}/${hash}`)).toStrictEqual(seen.data);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a PNG with a wrong checksum in its pixels, or a broken later frame, as a sound PNG of one frame",
    () =>
      Effect.gen(function* () {
        const png = yield* drawn(quarters(40, 30));
        for (const data of [misinflated(png), animatedPng(png)]) {
          const { stored } = yield* added(data);
          expect(chunksOf(stored.data).map(({ type }) => type)).toStrictEqual([
            "IHDR",
            "IDAT",
            "IEND",
          ]);
          expect(pixelsOf(stored.data)).toStrictEqual(pixelsOf(png));
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "scales an image down to 1568 pixels on its longest side and about 500 KB, and answers the size it had",
    () =>
      Effect.gen(function* () {
        const png = yield* drawn(photo(1700, 600));
        expect(png.length).toBeGreaterThan(1_000_000);
        const { answer, stored } = yield* added(png);
        expect(answer).toStrictEqual({
          session: S1,
          hash: sha256(stored.data),
          mime: stored.mime,
          width: 1568,
          height: 553,
          source: { width: 1700, height: 600 },
        });
        expect(stored.data.length).toBeLessThanOrEqual(limit);
        expect(yield* Effect.promise(() => new Bun.Image(stored.data).metadata())).toStrictEqual({
          width: 1568,
          height: 553,
          format: stored.mime.slice("image/".length),
        });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a row of pixels when it scales a line down", () =>
    Effect.gen(function* () {
      const { answer } = yield* added(yield* drawn(plain(4000, 1)));
      expect(answer).toMatchObject({ width: 1568, height: 1 });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a scaled image lossless when its PNG is within 500 KB", () =>
    Effect.gen(function* () {
      const { answer } = yield* added(yield* drawn(quarters(1700, 600)));
      expect(answer).toMatchObject({ mime: "image/png", width: 1568, height: 553 });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a JPEG over 500 KB as a smaller JPEG", () =>
    Effect.gen(function* () {
      const jpeg = yield* drawn(noise(255, 1500, 1000), "jpeg");
      expect(jpeg.length).toBeGreaterThan(limit);
      const { stored } = yield* added(jpeg);
      expect(stored.mime).toBe("image/jpeg");
      expect(stored.data.length).toBeLessThanOrEqual(limit);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps an image over 500 KB transparent, as a PNG, when one of its pixels is, and otherwise makes it a JPEG",
    () =>
      Effect.gen(function* () {
        const seen = yield* Effect.forEach([0, 254, 255], (alpha) =>
          Effect.gen(function* () {
            const { stored } = yield* added(yield* drawn(noise(alpha)));
            expect(stored.data.length).toBeLessThanOrEqual(limit);
            return stored.mime;
          }),
        );
        expect(seen).toStrictEqual(["image/png", "image/png", "image/jpeg"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a cut-out over 500 KB at its size, with its background clear and its subject opaque",
    () =>
      Effect.gen(function* () {
        const grain = noise(255);
        const png = yield* drawn({
          ...grain,
          pixel: (x, y) => {
            const pixel = grain.pixel(x, y);
            return Math.hypot(x / 600 - 0.5, y / 400 - 0.5) < 0.45 ? pixel : [0, 0, 0, 0];
          },
        });
        expect(png.length).toBeGreaterThan(limit);
        const { answer, stored } = yield* added(png);
        expect(answer).toMatchObject({ mime: "image/png", width: 600, height: 400 });
        expect(stored.data.length).toBeLessThanOrEqual(limit);
        const truecolour = yield* Effect.promise(() => new Bun.Image(stored.data).png().bytes());
        const alphas = (image: Uint8Array) => pixelsOf(image).filter((_, at) => at % 4 === 3);
        expect(Buffer.compare(alphas(truecolour), alphas(png))).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect("turns a JPEG upright, and answers its upright size", () =>
    Effect.gen(function* () {
      const jpeg = yield* drawn(quarters(300, 200), "jpeg");
      const seen = yield* Effect.forEach([1, 3, 6], (orientation) =>
        Effect.gen(function* () {
          const { answer, stored } = yield* added(turned(jpeg, orientation));
          const plainly = new Bun.Image(stored.data, { autoOrient: false });
          const { width, height, format } = yield* Effect.promise(() => plainly.metadata());
          expect(answer).toStrictEqual({
            session: S1,
            hash: sha256(stored.data),
            mime: "image/jpeg",
            width,
            height,
          });
          expect(stored.mime).toBe("image/jpeg");
          return { size: [width, height], format, colours: yield* colours(stored.data) };
        }),
      );
      expect(seen).toStrictEqual([
        { size: [300, 200], format: "jpeg", colours: [red, green, blue, white] },
        { size: [300, 200], format: "jpeg", colours: [white, blue, green, red] },
        { size: [200, 300], format: "jpeg", colours: [blue, red, white, green] },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the first frame of a GIF, and a WebP, as a PNG or a JPEG", () =>
    Effect.gen(function* () {
      const webp = yield* added(yield* drawn(quarters(64, 48), "webp"));
      expect(webp.answer).toMatchObject({ mime: webp.stored.mime, width: 64, height: 48 });
      expect(yield* colours(webp.stored.data)).toStrictEqual([red, green, blue, white]);
      const animated = yield* added(gif);
      expect(animated.answer).toMatchObject({ mime: animated.stored.mime, width: 16, height: 8 });
      expect(yield* colours(animated.stored.data, 1)).toStrictEqual([red]);
      for (const { stored } of [webp, animated])
        expect((yield* Effect.promise(() => new Bun.Image(stored.data).metadata())).format).toBe(
          stored.mime.slice("image/".length),
        );
    }).pipe(Effect.scoped),
  );

  it.effect("takes a GIF and a JPEG that hold the marks of a CgBI PNG and an animated WebP", () =>
    Effect.gen(function* () {
      const marked = gif.slice();
      marked.set(new TextEncoder().encode("CgBI"), 12);
      expect((yield* added(marked)).answer).toMatchObject({ width: 16, height: 8 });
      const jpeg = yield* drawn(quarters(64, 48), "jpeg");
      const comment = new TextEncoder().encode("  WEBPVP8X    \u0002");
      const commented = new Uint8Array([
        ...jpeg.subarray(0, 2),
        0xff,
        0xfe,
        0,
        comment.length + 2,
        ...comment,
        ...jpeg.subarray(2),
      ]);
      expect((yield* added(commented)).answer).toMatchObject({ width: 64, height: 48 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a broken image, an animated WebP, an Apple CgBI PNG, one over 20 MiB and one with too many pixels, and keeps nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(photo(200, 150));
        const wide = yield* drawn(plain(2000, 10));
        const signature = png.subarray(0, 8);
        const header = png.slice(16, 29);
        const end = chunk("IEND", new Uint8Array());
        const noPixels = [
          ...signature,
          ...chunk("IHDR", header),
          ...chunk("IDAT", new Uint8Array(500).fill(7)),
          ...end,
        ];
        new DataView(header.buffer).setUint32(0, 8193);
        new DataView(header.buffer).setUint32(4, 8192);
        const huge = [...signature, ...chunk("IHDR", header), ...png.subarray(33)];
        const tooLarge = new Uint8Array(20 * 1024 * 1024 + 1);
        tooLarge.set(png);
        const broken = [
          png.subarray(0, png.length / 2),
          png.subarray(0, -6),
          png.subarray(0, -end.length),
          miscounted(png),
          wide.subarray(0, -6),
          miscounted(wide),
          new Uint8Array(noPixels),
          new Uint8Array([...signature, ...new Uint8Array(500).fill(7)]),
          new Uint8Array(),
        ];
        const seen = yield* withImages(
          dir,
          Effect.forEach(
            [...broken, animatedWebp, cgbi(png), tooLarge, new Uint8Array(huge)],
            (data) => failureOf(add(S1, data)),
          ),
        );
        expect(seen).toStrictEqual([
          ...broken.map(() => "the image could not be decoded"),
          "the image is an animated WebP, which pico cannot decode; convert it to PNG first",
          "the image is an Apple CgBI PNG, which model providers reject",
          "the image is larger than 20 MiB",
          "the image has more than 67108864 pixels",
        ]);
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
