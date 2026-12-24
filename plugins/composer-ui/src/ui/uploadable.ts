import * as Effect from "effect/Effect";
import * as HtmlFiles from "effect/ui/html/HtmlFiles";
import type { DaemonFailed } from "@usepico/ui/client";

// The browser's own, which the types this package is checked with leave out.
interface Bitmap {
  readonly width: number;
  readonly height: number;
  readonly close: () => void;
}
declare const createImageBitmap: (file: File) => Promise<Bitmap>;
declare const OffscreenCanvas: new (
  width: number,
  height: number,
) => {
  readonly width: number;
  readonly height: number;
  readonly getContext: (type: "2d") => {
    imageSmoothingQuality: "low" | "medium" | "high";
    readonly drawImage: (
      image: Bitmap,
      x: number,
      y: number,
      width: number,
      height: number,
    ) => void;
  } | null;
  readonly convertToBlob: (options: { readonly type: string }) => Promise<Blob>;
};

// Bun's websocket server, which pico/server runs on, closes the connection on a longer message.
const messageLimit = 16 * 1024 * 1024;
// What the call's other fields may take of the message that carries the image in base64.
const callFields = 4 * 1024;
const uploadLimit = Math.floor((messageLimit - callFields) / 4) * 3;

// The longest side pico/images/add keeps.
const maxSide = 1568;

const refused = (why: string): DaemonFailed => ({ _tag: "Failed", message: `the image ${why}` });

const bytesOf = (blob: Blob) =>
  Effect.mapError(HtmlFiles.readAsBytes(blob), () => refused("could not be read"));

// A bitmap holds only the first frame, so pico/images/add could not refuse an animated WebP that
// was scaled here.
const isAnimatedWebp = (file: File) =>
  Effect.map(bytesOf(file.slice(0, 21)), (header) => {
    const text = String.fromCharCode(...header);
    return (
      text.startsWith("RIFF") && text.startsWith("WEBPVP8X", 8) && ((header[20] ?? 0) & 0x02) !== 0
    );
  });

const scaledDown = (file: File) =>
  Effect.gen(function* () {
    if (yield* isAnimatedWebp(file))
      return yield* Effect.fail(
        refused("is an animated WebP, which pico cannot decode; convert it to PNG first"),
      );
    const png = yield* Effect.tryPromise({
      try: async () => {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const canvas = new OffscreenCanvas(
          Math.max(1, Math.round(bitmap.width * scale)),
          Math.max(1, Math.round(bitmap.height * scale)),
        );
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("the canvas has no 2d context");
        context.imageSmoothingQuality = "high";
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        return canvas.convertToBlob({ type: "image/png" });
      },
      catch: () => refused("could not be decoded"),
    });
    return yield* bytesOf(png);
  });

// The file's bytes, or a PNG of its picture small enough for one message to pico/server.
export const uploadable = (file: File) =>
  file.size <= uploadLimit ? bytesOf(file) : scaledDown(file);
