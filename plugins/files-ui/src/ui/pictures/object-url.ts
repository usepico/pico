import * as Effect from "effect/Effect";
import { isSvgName, pictureType, svgType } from "../../picture.ts";
import type { Dimensions } from "../../schemas.ts";

// WebKit decodes a cut PNG or JPEG without error on createImageBitmap, load and decode, so these two are judged
// by their structure. Bytes after the end are fine: phones append trailers and videos to photos.
const pngEnds = (data: Uint8Array) => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 8;
  while (at + 12 <= data.length) {
    if (view.getUint32(at + 4) === 0x49454e44) return true;
    at += 12 + view.getUint32(at);
  }
  return false;
};

// Segments are skipped by their length up to the start of scan. Entropy-coded data stuffs every FF as FF 00, so
// the first FF D9 after it is the end, while an EXIF thumbnail's own FF D9 lies inside a skipped segment.
const jpegEnds = (data: Uint8Array) => {
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = data[at + 1] ?? 0;
    if (marker === 0xff) at += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else {
      const length = ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0);
      at += 2 + length;
      if (marker === 0xda) {
        for (; at + 1 < data.length; at += 1)
          if (data[at] === 0xff && data[at + 1] === 0xd9) return true;
        return false;
      }
    }
  }
  return false;
};

type Decoded = { readonly whole: boolean; readonly size?: Dimensions | undefined };

const sized = (width: number, height: number): Dimensions | undefined =>
  width > 0 && height > 0 ? { width, height } : undefined;

const isCut = (data: Uint8Array) => {
  const type = pictureType(data);
  if (type === "image/png") return !pngEnds(data);
  if (type === "image/jpeg") return !jpegEnds(data);
  return false;
};

// Chromium draws part of a cut raster picture and fires load, and only createImageBitmap, which decodes
// the whole picture (an animation's first frame), refuses it. It refuses an SVG as well, so an SVG is judged by the load and error of an image.
// The size is the one the picture is shown at, after its EXIF turn.
const drawable = async (blob: Blob, url: string) => {
  if (blob.type === svgType)
    return new Promise<Decoded>((resolve) => {
      const probe = new Image();
      probe.onload = () =>
        resolve({ whole: true, size: sized(probe.naturalWidth, probe.naturalHeight) });
      probe.onerror = () => resolve({ whole: false });
      probe.src = url;
    });
  try {
    const bitmap = await createImageBitmap(blob);
    const size = sized(bitmap.width, bitmap.height);
    bitmap.close();
    return { whole: true, size };
  } catch {
    return { whole: false };
  }
};

const live = new Set<string>();

// Whether the URL was made here and is not revoked yet. A query hands a view its last value after the stream that
// made the URL has ended, so a view draws a URL only while this holds.
export const isLive = (url: string) => live.has(url);

const onScreen = new Map<
  string,
  { readonly url: string; readonly maker: typeof URL; readonly dimensions?: Dimensions }
>();

// The newest picture drawn for a path whose URL is not revoked. A view that an edit of its document gives
// another key starts without the answer of its query, and draws this until the query answers. A URL is valid
// only for the URL class that made it.
export const drawnFor = (path: string) => {
  const found = onScreen.get(path);
  return found?.maker === globalThis.URL ? found : undefined;
};

export const keepDrawn = (path: string, url: string, dimensions: Dimensions | undefined) => {
  onScreen.set(path, {
    url,
    maker: globalThis.URL,
    ...(dimensions === undefined ? {} : { dimensions }),
  });
};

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
          for (const [path, entry] of onScreen) if (entry.url === made) onScreen.delete(path);
          URL.revokeObjectURL(made);
        }),
    );
    if (isCut(data)) return { url, whole: false };
    const { whole, size } = yield* Effect.promise(() => drawable(blob, url));
    return { url, whole, size };
  });
