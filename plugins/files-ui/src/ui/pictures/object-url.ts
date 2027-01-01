import * as Effect from "effect/Effect";
import { isSvgName, pictureType, svgType } from "../../picture.ts";

const endsWith = (data: Uint8Array, tail: ReadonlyArray<number>, skip = 0) =>
  tail.every((byte, at) => data[data.length - skip - tail.length + at] === byte);

// WebKit decodes a cut PNG or JPEG without error on createImageBitmap, load and decode, so these two are
// judged by their last bytes: a PNG ends with its IEND chunk and a JPEG with its end marker, maybe before zero padding.
export const isCut = (data: Uint8Array) => {
  const type = pictureType(data);
  if (type === "image/png") return !endsWith(data, [0x49, 0x45, 0x4e, 0x44], 4);
  if (type === "image/jpeg") {
    let end = data.length;
    while (end > 0 && data[end - 1] === 0) end -= 1;
    return !endsWith(data.subarray(0, end), [0xff, 0xd9]);
  }
  return false;
};

// Chromium draws part of a cut raster picture and fires load, and only createImageBitmap, which decodes
// the whole picture (an animation's first frame), refuses it. It refuses an SVG as well, so an SVG is judged by the load and error of an image.
const drawable = async (blob: Blob, url: string) => {
  if (blob.type === svgType)
    return new Promise<boolean>((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve(true);
      probe.onerror = () => resolve(false);
      probe.src = url;
    });
  try {
    (await createImageBitmap(blob)).close();
    return true;
  } catch {
    return false;
  }
};

const live = new Set<string>();

// Whether the URL was made here and is not revoked yet. A query hands a view its last value after the stream that
// made the URL has ended, so a view draws a URL only while this holds.
export const isLive = (url: string) => live.has(url);

// An object URL for the bytes of a picture, revoked when the scope ends, and whether the browser can draw all of it.
export const objectUrl = (path: string, data: Uint8Array) =>
  Effect.gen(function* () {
    const type = pictureType(data) ?? (isSvgName(path) ? svgType : "");
    const blob = new Blob([new Uint8Array(data)], { type });
    const url = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const made = URL.createObjectURL(blob);
        live.add(made);
        return made;
      }),
      (made) =>
        Effect.sync(() => {
          live.delete(made);
          URL.revokeObjectURL(made);
        }),
    );
    return { url, whole: !isCut(data) && (yield* Effect.promise(() => drawable(blob, url))) };
  });
