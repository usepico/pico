import * as Effect from "effect/Effect";
import { isSvgName, pictureType, svgType } from "../../picture.ts";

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
    return { url, whole: yield* Effect.promise(() => drawable(blob, url)) };
  });
