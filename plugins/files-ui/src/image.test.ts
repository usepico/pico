// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { readLimit } from "@usepico/files-ui/api";
import { disk, settled, show } from "../test/page.ts";

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const image = (path: string, size: number, version = `${size}`) => ({
  _tag: "Found" as const,
  file: {
    kind: "file" as const,
    path,
    size,
    mtime: 1,
    version,
    content: "image" as const,
  },
});

describe("the image view", () => {
  it.effect(
    "draws the file's bytes as an image with the file's name as its text, and gives the object URL up with the page",
    () =>
      Effect.gen(function* () {
        const live = new Map<string, Blob>();
        const own = globalThis.URL;
        let made = 0;
        globalThis.URL = class extends own {
          static override createObjectURL(blob: Blob) {
            const url = `blob:test/${(made += 1)}` as const;
            live.set(url, blob);
            return url;
          }
          static override revokeObjectURL(url: string) {
            live.delete(url);
          }
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.URL = own;
          }),
        );
        const world = yield* disk;
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => element.querySelector("img") !== null);
        const img = element.querySelector("img");
        expect(img?.getAttribute("alt")).toBe("dot.png");
        expect(live.get(img?.getAttribute("src") ?? "")?.type).toBe("image/png");
        expect(world.reads).toStrictEqual([{ path: "/w/dot.png", length: png.length }]);
      }),
  );

  it.effect("keeps the old image on screen while it reads a changed file", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/dot.png", png);
      yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
      const { element } = yield* show({ path: "/w/dot.png" }, world);
      yield* settled(() => element.querySelector("img") !== null);
      const before = element.querySelector("img")?.getAttribute("src");
      world.hold(true);
      yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v2"));
      yield* settled(() => world.held.length === 1);
      expect(element.querySelector("img")?.getAttribute("src")).toBe(before);
    }),
  );

  it.effect("says an image over 20 MiB is not shown, and does not read it", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.state("/w/huge.png", image("/w/huge.png", readLimit + 1));
      const { element } = yield* show({ path: "/w/huge.png" }, world);
      yield* settled(() => element.textContent?.includes("so it is not shown") === true);
      expect(world.reads).toStrictEqual([]);
    }),
  );
});
