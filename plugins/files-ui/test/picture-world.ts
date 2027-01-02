// A disk with one picture on it, and the parts of its page a test of pictures reads.
import * as Effect from "effect/Effect";
import type { Element } from "happy-dom";
import { browser, pngOf, viewport } from "./pictures.ts";
import { disk } from "./page.ts";

export const png = pngOf(40, 20);
export const other = pngOf(10, 30);
export const cutPng = Uint8Array.from([...png.slice(0, -1), 0xff]);

export const picture = (
  path: string,
  size: number,
  version = `${size}`,
  dimensions: { readonly width: number; readonly height: number } | undefined = {
    width: 40,
    height: 20,
  },
  content: "text" | "image" | "binary" = "image",
) => ({
  _tag: "Found" as const,
  file: {
    kind: "file" as const,
    path,
    size,
    mtime: 1,
    version,
    content,
    ...(dimensions === undefined ? {} : { dimensions }),
  },
});

export const frames = (element: Element) => [
  ...element.querySelectorAll('[data-testid="files-ui/picture"]'),
];
export const imgs = (element: Element) => [...element.querySelectorAll("img")];
export const dock = "/w/img/dock.png";

export const withDock = Effect.gen(function* () {
  const screen = yield* viewport;
  const { live, revoked, unloaded } = yield* browser;
  const world = yield* disk;
  yield* world.file(dock, png);
  yield* world.state(dock, picture(dock, png.length, "v1"));
  return { screen, live, revoked, unloaded, world };
});
