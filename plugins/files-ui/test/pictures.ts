// The first bytes of files of each picture format, and a browser double that decides what it can draw.
import * as Effect from "effect/Effect";

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
const le = (value: number, bytes: number) =>
  Array.from({ length: bytes }, (_, at) => Math.floor(value / 256 ** at) % 256);

export const ftyp = (major: string, ...compatible: ReadonlyArray<string>) =>
  Uint8Array.from([
    0,
    0,
    0,
    16 + 4 * compatible.length,
    ...ascii("ftyp"),
    ...ascii(major),
    0,
    0,
    0,
    0,
    ...compatible.flatMap(ascii),
    ...Array.from({ length: 64 }, (_, at) => at),
  ]);

export const avif = ftyp("avif", "mif1", "miaf");
export const avifByCompatibleBrand = ftyp("mif1", "miaf", "avif");
export const heic = ftyp("heic", "mif1", "miaf");
export const mp4 = ftyp("isom", "isom", "iso2", "avc1", "mp41");

export const bmp = (headerSize = 40, planes = 1) =>
  Uint8Array.from([
    ...ascii("BM"),
    ...le(70, 4),
    0,
    0,
    0,
    0,
    ...le(54, 4),
    ...le(headerSize, 4),
    ...(headerSize === 12 ? [...le(2, 2), ...le(2, 2)] : [...le(2, 4), ...le(2, 4)]),
    ...le(planes, 2),
    ...le(24, 2),
    ...Array.from({ length: 24 }, () => 0),
  ]);

export const ico = (
  count = 1,
  entry: {
    readonly type?: number;
    readonly reserved?: number;
    readonly planes?: number;
    readonly bits?: number;
    readonly size?: number;
    readonly offset?: number;
  } = {},
) =>
  Uint8Array.from([
    0,
    0,
    entry.type ?? 1,
    0,
    ...le(count, 2),
    16,
    16,
    0,
    entry.reserved ?? 0,
    ...le(entry.planes ?? 1, 2),
    ...le(entry.bits ?? 32, 2),
    ...le(entry.size ?? 40, 4),
    ...le(entry.offset ?? 6 + 16 * count, 4),
    ...Array.from({ length: 40 }, () => 0),
  ]);

const be = (value: number) => le(value, 4).toReversed();

export const pngOf = (width: number, height: number) =>
  Uint8Array.from([
    0x89,
    ...ascii("PNG\r\n"),
    0x1a,
    0x0a,
    ...be(13),
    ...ascii("IHDR"),
    ...be(width),
    ...be(height),
    8,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...be(0),
    ...ascii("IEND"),
    0xae,
    0x42,
    0x60,
    0x82,
  ]);

export const withBytes = (bytes: Uint8Array, at: number, ...replacement: ReadonlyArray<number>) => {
  const copy = bytes.slice();
  copy.set(replacement, at);
  return copy;
};

export const pdf = (text = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n") =>
  new TextEncoder().encode(text);

// What a browser does with a picture, for a page in happy-dom: it hands out object URLs, and draws a picture
// unless its last byte is 0xff, at the size its PNG header gives. createImageBitmap judges a picture that is not an SVG, and the load or error of
// an image judges an SVG whose text holds "broken". An img that is given a URL no Image has loaded yet would be incomplete
// in the browser until the URL loads, so unloaded lists those URLs. Everything is put back when the scope ends.
export const browser = Effect.gen(function* () {
  const live = new Map<string, Blob>();
  const revoked: Array<string> = [];
  const loaded = new Set<string>();
  const unloaded: Array<string> = [];
  const own = {
    setAttribute: Reflect.get(
      HTMLImageElement.prototype,
      "setAttribute",
    ) as Element["setAttribute"],
    url: globalThis.URL,
    image: globalThis.Image,
    bitmap: globalThis.createImageBitmap,
  };
  HTMLImageElement.prototype.setAttribute = function (name: string, value: string) {
    if (name === "src" && !loaded.has(value)) unloaded.push(value);
    return own.setAttribute.call(this, name, value);
  };
  let made = 0;
  globalThis.URL = class extends own.url {
    static override createObjectURL(blob: Blob) {
      const url = `blob:test/${(made += 1)}` as const;
      live.set(url, blob);
      return url;
    }
    static override revokeObjectURL(url: string) {
      live.delete(url);
      revoked.push(url);
    }
  };
  globalThis.createImageBitmap = async (source: ImageBitmapSource) => {
    if ((source as Blob).type === "image/svg+xml")
      throw new DOMException("cannot decode", "InvalidStateError");
    const bytes = new Uint8Array(await (source as Blob).arrayBuffer());
    if (bytes.at(-1) === 0xff) throw new DOMException("cannot decode", "InvalidStateError");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sized = bytes.length >= 24 && view.getUint32(12) === 0x49484452;
    return {
      width: sized ? view.getUint32(16) : 0,
      height: sized ? view.getUint32(20) : 0,
      close: () => undefined,
    } as ImageBitmap;
  };
  globalThis.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(url: string) {
      this.url = url;
      void live
        .get(url)
        ?.text()
        .then((text) => {
          if (text.includes("broken")) this.onerror?.();
          else {
            loaded.add(url);
            this.onload?.();
          }
        });
    }
    url = "";
    async decode() {
      const text = (await live.get(this.url)?.text()) ?? "";
      if (text.includes("broken")) throw new DOMException("cannot decode", "EncodingError");
      loaded.add(this.url);
    }
  } as unknown as typeof Image;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      HTMLImageElement.prototype.setAttribute = own.setAttribute;
      globalThis.URL = own.url;
      globalThis.Image = own.image;
      globalThis.createImageBitmap = own.bitmap;
    }),
  );
  return { live, revoked, unloaded };
});

// An IntersectionObserver double: nothing is near until a test says so with near(element, true).
export const viewport = Effect.acquireRelease(
  Effect.sync(() => {
    const own = globalThis.IntersectionObserver;
    const observers = new Set<Observer>();
    class Observer {
      readonly seen = new Set<object>();
      readonly listener: (entries: Array<{ target: object; isIntersecting: boolean }>) => void;
      constructor(listener: (entries: Array<{ target: object; isIntersecting: boolean }>) => void) {
        this.listener = listener;
        observers.add(this);
      }
      observe(element: object) {
        this.seen.add(element);
      }
      disconnect() {
        this.seen.clear();
        observers.delete(this);
      }
    }
    globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
    return {
      own,
      observed: () => [...observers].reduce((total, each) => total + each.seen.size, 0),
      near: (element: object, isIntersecting: boolean) => {
        for (const each of observers)
          if (each.seen.has(element)) each.listener([{ target: element, isIntersecting }]);
      },
    };
  }),
  ({ own }) =>
    Effect.sync(() => {
      globalThis.IntersectionObserver = own;
    }),
);
