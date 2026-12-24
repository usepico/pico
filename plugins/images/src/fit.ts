import * as Effect from "effect/Effect";
import { ActionFailed } from "@usepico/kernel-api";
import { type ImageRef, sourceLimit } from "./api.ts";

const maxSide = 1568;
const maxBytes = 500 * 1024;
const maxPixels = 8192 * 8192;
const scales = [1, 0.75, 0.5, 0.35];
const qualities = [80, 60, 40];

export interface Size {
  readonly width: number;
  readonly height: number;
}

type Format = "png" | "palette" | number;

interface Encoded extends Size {
  readonly mime: ImageRef["mime"];
  readonly data: Uint8Array;
}

export interface Fitted {
  readonly image: Encoded;
  readonly source: Size;
}

const refused = (why: string) => ActionFailed.failed(`the image ${why}`);

const tooManyPixels = (cause: unknown) =>
  cause instanceof Error && "code" in cause && cause.code === "ERR_IMAGE_TOO_MANY_PIXELS";

const decoded = <A>(data: Uint8Array, run: (image: Bun.Image) => Promise<A>) =>
  Effect.tryPromise({
    try: () => run(new Bun.Image(data, { maxPixels })),
    catch: (cause) =>
      refused(tooManyPixels(cause) ? `has more than ${maxPixels} pixels` : "could not be decoded"),
  });

const ascii = (data: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...data.subarray(start, end));

const isPng = (data: Uint8Array) => ascii(data, 0, 8) === "\u0089PNG\r\n\u001a\n";

// Bun.Image decodes a PNG with a wrong checksum or without its end, and shows damaged pixels.
const isIntact = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.length);
  for (let start = 8; start + 12 <= png.length;) {
    const crc = start + 8 + view.getUint32(start);
    if (crc + 4 > png.length) return false;
    if (Bun.hash.crc32(png.subarray(start + 4, crc)) !== view.getUint32(crc)) return false;
    if (ascii(png, start + 4, start + 8) === "IEND") return true;
    start = crc + 4;
  }
  return false;
};

const webpFlags = { animation: 0x02, alpha: 0x10 };

const hasFlag = (data: Uint8Array, flag: number) =>
  ascii(data, 0, 4) === "RIFF" &&
  ascii(data, 8, 16) === "WEBPVP8X" &&
  ((data[20] ?? 0) & flag) !== 0;

const scaled = ({ width, height }: Size, scale: number): Size => ({
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale)),
});

const encoded = (
  data: Uint8Array,
  size: Size,
  format: Format,
): Effect.Effect<Encoded, ActionFailed> =>
  Effect.map(
    decoded(data, (image) => {
      const resized = image.resize(size.width, size.height);
      return typeof format === "number"
        ? resized.jpeg({ quality: format }).bytes()
        : resized.png({ palette: format === "palette" }).bytes();
    }),
    (bytes) => ({
      ...size,
      mime: typeof format === "number" ? "image/jpeg" : "image/png",
      data: bytes,
    }),
  );

// libwebp looks at every pixel and sets the alpha flag of a WebP with a transparent one.
const hasTransparency = (data: Uint8Array) =>
  Effect.map(
    decoded(data, (image) => image.webp({ quality: 0 }).bytes()),
    (webp) => hasFlag(webp, webpFlags.alpha),
  );

const fits = (data: Uint8Array) => data.length <= maxBytes;

const firstFitting = (data: Uint8Array, target: Size, formats: ReadonlyArray<Format>) =>
  Effect.gen(function* () {
    for (const scale of scales)
      for (const format of formats) {
        const image = yield* encoded(data, scaled(target, scale), format);
        if (fits(image.data)) return image;
      }
    return yield* Effect.die(new Error("no scale and format made the image small enough"));
  });

const shrunk = (data: Uint8Array, target: Size, isJpeg: boolean) =>
  Effect.gen(function* () {
    if (isJpeg) return yield* firstFitting(data, target, qualities);
    const png = yield* encoded(data, target, "png");
    if (fits(png.data)) return png;
    const formats = (yield* hasTransparency(png.data)) ? (["palette"] as const) : qualities;
    return yield* firstFitting(png.data, target, formats);
  });

export const fitted = (data: Uint8Array): Effect.Effect<Fitted, ActionFailed> =>
  Effect.gen(function* () {
    if (data.length > sourceLimit)
      return yield* refused(`is larger than ${sourceLimit / 1024 / 1024} MiB`);
    if (isPng(data) && ascii(data, 12, 16) === "CgBI")
      return yield* refused("is an Apple CgBI PNG, which model providers reject");
    if (hasFlag(data, webpFlags.animation))
      return yield* refused(
        "is an animated WebP, which pico cannot decode; convert it to PNG first",
      );
    if (isPng(data) && !isIntact(data)) return yield* refused("could not be decoded");
    const { format, width, height } = yield* decoded(data, (image) => image.metadata());
    const source = { width, height };
    const scale = Math.min(1, maxSide / Math.max(width, height));
    return { image: yield* shrunk(data, scaled(source, scale), format === "jpeg"), source };
  });
