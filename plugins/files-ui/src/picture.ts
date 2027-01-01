import { imageFormat } from "@usepico/images/api";
import type { Dimensions } from "./schemas.ts";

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

const svgUnits: Readonly<Record<string, number>> = {
  "": 1,
  px: 1,
  em: 16,
  pt: 4 / 3,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
};

// A length a browser lays the root out at, 0 or less for a length it lays out as empty, and undefined for a
// percentage, auto or anything else it takes as missing. An ex depends on the font, so it gives NaN.
const lengthOf = (value: string | undefined) => {
  if (/^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?ex\s*$/iu.test(value ?? "")) return Number.NaN;
  const found = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|em|pt|pc|mm|cm|in)?\s*$/iu.exec(
    value ?? "",
  );
  const scale = svgUnits[found?.[2]?.toLowerCase() ?? ""];
  return found === null || scale === undefined ? undefined : Number(found[1]) * scale;
};

const attributesOf = (tag: string) => {
  const found = new Map<string, string>();
  for (const [, name, double, single] of tag.matchAll(
    /([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu,
  ))
    if (name !== undefined && !found.has(name)) found.set(name, double ?? single ?? "");
  return found;
};

const ratioOf = (viewBox: string | undefined) => {
  const [, , width, height] = (viewBox ?? "")
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  return width !== undefined && height !== undefined && width > 0 && height > 0
    ? width / height
    : undefined;
};

const defaultWidth = 300;
const defaultHeight = 150;

// What a browser lays an SVG out at as a picture: its width and height, and for the one that is missing the
// ratio of its viewBox, or else 300 by 150; with neither given, the viewBox fitted into 300 by 150.
// undefined when the file has no root yet in these bytes, or the root is empty or depends on the font.
const svgDimensions = (head: Uint8Array): Dimensions | undefined => {
  const text = new TextDecoder().decode(head).replace(/<!--[\s\S]*?-->/gu, "");
  const open = text.indexOf("<!--");
  const tag = /<svg(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/u.exec(
    open < 0 ? text : text.slice(0, open),
  )?.[0];
  if (tag === undefined) return undefined;
  const attributes = attributesOf(tag);
  const width = lengthOf(attributes.get("width"));
  const height = lengthOf(attributes.get("height"));
  const ratio = ratioOf(attributes.get("viewBox"));
  const found =
    width !== undefined && height !== undefined
      ? { width, height }
      : width !== undefined
        ? { width, height: ratio === undefined ? defaultHeight : width / ratio }
        : height !== undefined
          ? { width: ratio === undefined ? defaultWidth : height * ratio, height }
          : ratio === undefined
            ? { width: defaultWidth, height: defaultHeight }
            : ratio >= defaultWidth / defaultHeight
              ? { width: defaultWidth, height: defaultWidth / ratio }
              : { width: defaultHeight * ratio, height: defaultHeight };
  return Number.isFinite(found.width) &&
    Number.isFinite(found.height) &&
    found.width > 0 &&
    found.height > 0
    ? found
    : undefined;
};

const rasterDimensions = async (head: Uint8Array): Promise<Dimensions | undefined> => {
  try {
    const { width, height } = await new Bun.Image(head).metadata();
    return width > 0 && height > 0 ? { width, height } : undefined;
  } catch {
    return undefined;
  }
};

// The size a picture shows at, from the first bytes of its file, or undefined when they do not tell it.
// A JPEG's size sits after its EXIF block and an SVG's root may follow a long comment, so one whose
// head tells nothing is looked at again with more of its file.
export const dimensionsOf = async (
  path: string,
  head: Uint8Array,
  more: () => Promise<Uint8Array>,
): Promise<Dimensions | undefined> => {
  const type = pictureType(head);
  if (type === undefined) {
    if (!isSvgName(path)) return undefined;
    return svgDimensions(head) ?? svgDimensions(await more());
  }
  const found = await rasterDimensions(head);
  return found === undefined && type === "image/jpeg" ? rasterDimensions(await more()) : found;
};
