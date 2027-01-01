import { describe, expect, it } from "@effect/vitest";
import { isCut } from "./ui/pictures/object-url.ts";

const iend = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
const png = (...tail: ReadonlyArray<number>) =>
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, ...tail]);
const jpeg = (...tail: ReadonlyArray<number>) =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7, 8, ...tail]);

describe("a cut picture", () => {
  it("is a PNG that does not end with its IEND chunk", () => {
    expect(isCut(png(...iend))).toBe(false);
    expect(isCut(png(...iend.slice(0, 6)))).toBe(true);
    expect(isCut(png())).toBe(true);
    expect(isCut(png(...iend, 0))).toBe(true);
  });

  it("is a JPEG that does not end with its end marker, before any zero padding", () => {
    expect(isCut(jpeg(9, 0xff, 0xd9))).toBe(false);
    expect(isCut(jpeg(9, 0xff, 0xd9, 0, 0, 0))).toBe(false);
    expect(isCut(jpeg(9, 0xff))).toBe(true);
    expect(isCut(jpeg(9, 0xff, 0xd9, 1))).toBe(true);
    expect(isCut(jpeg())).toBe(true);
  });

  it("is never another format, which the browser judges", () => {
    expect(isCut(new TextEncoder().encode("GIF89a\u0001\u0002"))).toBe(false);
    expect(isCut(new Uint8Array())).toBe(false);
  });
});
