// Image files for tests, drawn pixel by pixel and encoded by Bun.Image, which reads a BMP but
// writes none.
import * as Effect from "effect/Effect";

export type Pixel = readonly [red: number, green: number, blue: number, alpha?: number];

export interface Drawing {
  readonly width: number;
  readonly height: number;
  readonly pixel: (x: number, y: number) => Pixel;
}

const bmpOf = ({ width, height, pixel }: Drawing) => {
  const header = 122;
  const bytes = new Uint8Array(header + width * height * 4);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, header, true);
  view.setUint32(14, header - 14, true);
  view.setInt32(18, width, true);
  view.setInt32(22, -height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  view.setUint32(30, 3, true);
  for (const at of [0, 1, 2, 3]) bytes[54 + at * 5] = 0xff;
  for (let y = 0, at = header; y < height; y++)
    for (let x = 0; x < width; x++, at += 4) {
      const [red, green, blue, alpha = 255] = pixel(x, y);
      bytes[at] = red;
      bytes[at + 1] = green;
      bytes[at + 2] = blue;
      bytes[at + 3] = alpha;
    }
  return bytes;
};

export const drawn = (drawing: Drawing, format: "png" | "jpeg" | "webp" = "png") =>
  Effect.promise(() => new Bun.Image(bmpOf(drawing))[format]().bytes());

export const plain = (width: number, height: number): Drawing => ({
  width,
  height,
  pixel: () => [40, 90, 200],
});

// Red, green, blue and white quarters, from the top left to the bottom right, so that a turned or
// flipped image shows.
export const quarters = (width: number, height: number): Drawing => ({
  width,
  height,
  pixel: (x, y) =>
    y < height / 2
      ? x < width / 2
        ? [255, 0, 0]
        : [0, 255, 0]
      : x < width / 2
        ? [0, 0, 255]
        : [255, 255, 255],
});

// Soft shapes under grain, as in a photo, so its PNG takes several MB at 3000x2000.
export const photo = (width: number, height: number): Drawing => {
  let seed = 1;
  const grain = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 24) / 12;
  };
  return {
    width,
    height,
    pixel: (x, y) => [
      110 + 90 * Math.sin(x / 90) + grain(),
      110 + 90 * Math.cos(y / 70) + grain(),
      110 + 90 * Math.sin((x + y) / 110) + grain(),
    ],
  };
};

const withByte = (bytes: Uint8Array, at: number, insert: Uint8Array) => {
  const joined = new Uint8Array(bytes.length + insert.length);
  joined.set(bytes.subarray(0, at));
  joined.set(insert, at);
  joined.set(bytes.subarray(at), at + insert.length);
  return joined;
};

// The JPEG with an EXIF segment that names how a viewer turns it upright.
export const turned = (jpeg: Uint8Array, orientation: number) => {
  const exif = [...new TextEncoder().encode("Exif\0\0MM"), 0, 42, 0, 0, 0, 8, 0, 1];
  const tag = [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const length = 2 + exif.length + tag.length;
  return withByte(jpeg, 2, new Uint8Array([0xff, 0xe1, 0, length, ...exif, ...tag]));
};

// A PNG chunk: its length, type and data, and their CRC.
export const chunk = (type: string, data: Uint8Array) => {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(type), 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, Bun.hash.crc32(bytes.subarray(4, 8 + data.length)));
  return bytes;
};

interface Chunk {
  readonly type: string;
  readonly data: Uint8Array;
}

export const chunksOf = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset, png.length);
  const chunks: Array<Chunk> = [];
  for (let start = 8; start < png.length;) {
    const end = start + 8 + view.getUint32(start);
    const type = new TextDecoder("latin1").decode(png.subarray(start + 4, start + 8));
    chunks.push({ type, data: png.subarray(start + 8, end) });
    start = end + 4;
  }
  return chunks;
};

const pngOf = (chunks: ReadonlyArray<Chunk>) =>
  new Uint8Array(
    Buffer.concat([
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ...chunks.map(({ type, data }) => chunk(type, data)),
    ]),
  );

const bigEndian = (...numbers: ReadonlyArray<number>) =>
  numbers.flatMap((number) => [number >>> 24, number >>> 16, number >>> 8, number]);

// A black PNG of side x side grey pixels, which takes little time to make at any size.
export const black = (side: number) => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, side);
  view.setUint32(4, side);
  header[8] = 8;
  const raw = new Uint8Array((side + 1) * side);
  const pixels = new Uint8Array(
    Buffer.concat([
      new Uint8Array([0x78, 0x01]),
      Bun.deflateSync(raw, { level: 1 }),
      new Uint8Array(bigEndian(Bun.hash.adler32(raw))),
    ]),
  );
  return pngOf([
    { type: "IHDR", data: header },
    { type: "IDAT", data: pixels },
    { type: "IEND", data: new Uint8Array() },
  ]);
};

// The PNG with a wrong checksum at the end of its compressed pixels, inside a chunk whose CRC is right.
export const misinflated = (png: Uint8Array) =>
  pngOf(
    chunksOf(png).map(({ type, data }) => ({
      type,
      data: type === "IDAT" ? data.with(-1, (data.at(-1) ?? 0) ^ 1) : data,
    })),
  );

// An animated PNG that shows the PNG first and then a frame whose pixels are garbage.
export const animatedPng = (png: Uint8Array) => {
  const [header, ...rest] = chunksOf(png);
  if (header === undefined) throw new Error("the PNG has no chunks");
  const frame = (sequence: number): Chunk => ({
    type: "fcTL",
    data: new Uint8Array([
      ...bigEndian(sequence),
      ...header.data.subarray(0, 8),
      ...bigEndian(0, 0, 0x0001000a),
      0,
      0,
    ]),
  });
  return pngOf([
    header,
    { type: "acTL", data: new Uint8Array(bigEndian(2, 0)) },
    frame(0),
    ...rest.slice(0, -1),
    frame(1),
    {
      type: "fdAT",
      data: new Uint8Array([...bigEndian(2), ...Array.from({ length: 40 }, () => 7)]),
    },
    ...rest.slice(-1),
  ]);
};

// The PNG with one bit of its CRC of the pixels flipped.
export const miscounted = (png: Uint8Array) => {
  const bytes = png.slice();
  const type = new TextDecoder("latin1").decode(png).indexOf("IDAT");
  const crc = type + 4 + new DataView(bytes.buffer).getUint32(type - 4);
  bytes[crc] = (bytes[crc] ?? 0) ^ 1;
  return bytes;
};

// The PNG with the CgBI chunk Xcode puts first in the PNGs of an iOS app.
export const cgbi = (png: Uint8Array) =>
  withByte(png, 8, chunk("CgBI", new Uint8Array([0x50, 0, 0x20, 2])));

// A 16x8 WebP of two frames, the first red and the second green.
export const animatedWebp = Uint8Array.fromBase64(
  "UklGRsoAAABXRUJQVlA4WAoAAAACAAAADwAABwAAQU5JTQYAAAAAAAAAAABBTk1GSgAAAAAAAAAAAA8AAAcAAGQAAAJWUDggMgAAADABAJ0BKhAACAABQCYloAADcAD+8ut///mwP/bz/wR6Af//0uD//pcH//S4P/SkAAAAQU5NRkwAAAAAAAAAAAAPAAAHAABkAAAAVlA4IDQAAAA0AQCdASoQAAgAAAAmJaAAA3AA/ukiH//3nz//ufP/+58/6M///yn7//I4//8jj/5QIAAA",
);

// A 16x8 GIF of two frames, the first red and the second green.
export const gif = Uint8Array.fromBase64(
  "R0lGODlhEAAIAIEAAP8AAAAAAAAAAAAAACH5BAAKAAAALAAAAAAQAAgAAAgVAAEIHEiwoMGDCBMqXMiwocOHCAMCACH5BAEKAAEALAAAAAAQAAgAgQD/AAAAAAAAAAAAAAgVAAEIHEiwoMGDCBMqXMiwocOHCAMCADs=",
);

const paeth = (left: number, up: number, corner: number) => {
  const [toLeft, toUp, toCorner] = [up - corner, left - corner, left + up - 2 * corner].map(
    Math.abs,
  );
  if (toLeft === undefined || toUp === undefined || toCorner === undefined) return 0;
  return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
};

// The red, green, blue and alpha of each pixel of a PNG Bun.Image wrote, row by row. Throws on
// compressed pixels with a wrong checksum.
export const pixelsOf = (png: Uint8Array) => {
  const [header, ...rest] = chunksOf(png);
  if (header?.data[9] !== 6) throw new Error("the PNG is not one of red, green, blue and alpha");
  const stride = new DataView(header.data.buffer, header.data.byteOffset).getUint32(0) * 4;
  const raw = Bun.inflateSync(
    Buffer.concat(rest.filter(({ type }) => type === "IDAT").map(({ data }) => data)),
    { windowBits: 15 },
  );
  const pixels = new Uint8Array((raw.length / (stride + 1)) * stride);
  for (let at = 0; at < pixels.length; at++) {
    const x = at % stride;
    const start = Math.floor(at / stride) * (stride + 1);
    const left = x < 4 ? 0 : (pixels[at - 4] ?? 0);
    const up = pixels[at - stride] ?? 0;
    const corner = x < 4 ? 0 : (pixels[at - stride - 4] ?? 0);
    const added = [0, left, up, (left + up) >> 1, paeth(left, up, corner)];
    pixels[at] = (raw[start + 1 + x] ?? 0) + (added[raw[start] ?? 0] ?? 0);
  }
  return pixels;
};

// The red, green, blue and alpha of the image shrunk to size x size pixels, row by row, each rounded
// to a multiple of 51, so the small errors of a JPEG do not show.
export const colours = (image: Uint8Array, size = 2) =>
  Effect.map(
    Effect.promise(() =>
      new Bun.Image(image).resize(size, size, { filter: "nearest" }).png().bytes(),
    ),
    (png) => {
      const pixels = pixelsOf(png);
      return Array.from({ length: size * size }, (_, at) =>
        Array.from(pixels.subarray(at * 4, at * 4 + 4), (value) => Math.round(value / 51) * 51),
      );
    },
  );

export { certificate, plainSite, type Seen, secureSite } from "./site.ts";
