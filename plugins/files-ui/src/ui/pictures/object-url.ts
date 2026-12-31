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

// An object URL for the bytes of a picture, revoked when the scope ends, and whether the browser can draw all of it.
export const objectUrl = (path: string, data: Uint8Array) =>
  Effect.gen(function* () {
    const type = pictureType(data) ?? (isSvgName(path) ? svgType : "");
    const blob = new Blob([new Uint8Array(data)], { type });
    const url = yield* Effect.acquireRelease(
      Effect.sync(() => URL.createObjectURL(blob)),
      (made) => Effect.sync(() => URL.revokeObjectURL(made)),
    );
    return { url, whole: yield* Effect.promise(() => drawable(blob, url)) };
  });
