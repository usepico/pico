import { imageFormat } from "@usepico/images/api";

export const svgType = "image/svg+xml";

const imageTypes: Readonly<Record<string, string>> = {
  PNG: "image/png",
  JPEG: "image/jpeg",
  GIF: "image/gif",
  WebP: "image/webp",
};

const u16 = (head: Uint8Array, at: number) => (head[at] ?? 0) | ((head[at + 1] ?? 0) << 8);
const u32 = (head: Uint8Array, at: number) => u16(head, at) + u16(head, at + 2) * 0x10000;
const ascii = (head: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...head.subarray(from, to));

const bmpHeaderSizes = new Set([40, 52, 56, 64, 108, 124]);

const isBmp = (head: Uint8Array) =>
  head[0] === 0x42 &&
  head[1] === 0x4d &&
  (u32(head, 14) === 12
    ? u16(head, 22) === 1
    : bmpHeaderSizes.has(u32(head, 14)) && u16(head, 26) === 1);

const isIco = (head: Uint8Array) => {
  const count = u16(head, 4);
  return (
    u32(head, 0) === 0x00010000 &&
    count >= 1 &&
    u16(head, 10) <= 1 &&
    [0, 1, 4, 8, 16, 24, 32].includes(u16(head, 12)) &&
    u32(head, 14) > 0 &&
    u32(head, 18) >= 6 + 16 * count
  );
};

// AVIF, HEIC and MP4 share one container, told apart by the brands of the ftyp box.
const isAvif = (head: Uint8Array) => {
  const size =
    (head[0] ?? 0) * 0x1000000 + ((head[1] ?? 0) << 16) + ((head[2] ?? 0) << 8) + (head[3] ?? 0);
  if (ascii(head, 4, 8) !== "ftyp" || size < 16) return false;
  const brands = [ascii(head, 8, 12)];
  for (let at = 16; at + 4 <= Math.min(size, head.length); at += 4)
    brands.push(ascii(head, at, at + 4));
  return brands.includes("avif") || brands.includes("avis");
};

export const pictureType = (head: Uint8Array): string | undefined => {
  const format = imageFormat(head);
  if (format !== undefined) return imageTypes[format];
  if (isAvif(head)) return "image/avif";
  if (isBmp(head)) return "image/bmp";
  if (isIco(head)) return "image/x-icon";
  return undefined;
};

export const isSvgName = (path: string) => path.toLowerCase().endsWith(".svg");

export const isPdf = (head: Uint8Array) => ascii(head, 0, 5) === "%PDF-";
