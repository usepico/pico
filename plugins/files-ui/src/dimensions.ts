import { isSvgName, pictureType } from "./picture.ts";
import type { Dimensions } from "./schemas.ts";

const svgUnits: Readonly<Record<string, number>> = {
  "": 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
};

const lengthOf = (value: string | undefined) => {
  const found = /^\s*(\d*\.?\d+)(px|pt|pc|mm|cm|in)?\s*$/u.exec(value ?? "");
  const scale = svgUnits[found?.[2] ?? ""];
  const length = found === null || scale === undefined ? 0 : Number(found[1]) * scale;
  return length > 0 ? length : undefined;
};

const attributeOf = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "u").exec(tag)?.slice(1).find(Boolean);

const boxOf = (viewBox: string | undefined) => {
  const [, , width, height] = (viewBox ?? "")
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  return width !== undefined && height !== undefined && width > 0 && height > 0
    ? { width, height }
    : undefined;
};

// What a browser lays an SVG out at as a picture: its width and height, the one that is missing from the
// ratio of its viewBox, or the viewBox itself.
const svgDimensions = (head: Uint8Array): Dimensions | undefined => {
  const tag = /<svg(\s[^>]*)?>/u.exec(new TextDecoder().decode(head))?.[0];
  if (tag === undefined) return undefined;
  const width = lengthOf(attributeOf(tag, "width"));
  const height = lengthOf(attributeOf(tag, "height"));
  const box = boxOf(attributeOf(tag, "viewBox"));
  if (width !== undefined && height !== undefined) return { width, height };
  if (box === undefined) return undefined;
  if (width !== undefined) return { width, height: (width * box.height) / box.width };
  if (height !== undefined) return { width: (height * box.width) / box.height, height };
  return box;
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
// A JPEG's size sits after its EXIF block, which may be longer than the head, so a JPEG whose head tells
// nothing is looked at again with more of its file.
export const dimensionsOf = async (
  path: string,
  head: Uint8Array,
  more: () => Promise<Uint8Array>,
): Promise<Dimensions | undefined> => {
  const type = pictureType(head);
  if (type === undefined) return isSvgName(path) ? svgDimensions(head) : undefined;
  const found = await rasterDimensions(head);
  return found === undefined && type === "image/jpeg" ? rasterDimensions(await more()) : found;
};
