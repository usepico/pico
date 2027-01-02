// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { Element } from "happy-dom";
import { readLimit } from "@usepico/files-ui/api";
import { avif, bmp, browser, ico } from "../test/pictures.ts";
import {
  checked,
  click,
  disk,
  diskOver,
  labels,
  nth,
  quiet,
  settled,
  sha256Of,
  show,
} from "../test/page.ts";

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);
const cutPng = Uint8Array.from([...png.slice(0, -1), 0xff]);

const image = (
  path: string,
  size: number,
  version = `${size}`,
  content: "text" | "image" | "binary" = "image",
) => ({
  _tag: "Found" as const,
  file: { kind: "file" as const, path, size, mtime: 1, version, content },
});

const imgOf = (element: Element) => element.querySelector("img");
const said = "This image cannot be shown because it contains errors.";

describe("the image view", () => {
  it.effect(
    "draws the file's bytes as an image with the file's name as its text, typed by the bytes, and gives each object URL up when it is replaced",
    () =>
      Effect.gen(function* () {
        const { live, revoked } = yield* browser;
        const world = yield* disk;
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => imgOf(element) !== null);
        const first = imgOf(element)?.getAttribute("src") ?? "";
        expect(imgOf(element)?.getAttribute("alt")).toBe("dot.png");
        expect(live.get(first)?.type).toBe("image/png");
        expect(world.reads).toStrictEqual([{ path: "/w/dot.png", length: readLimit }]);

        yield* world.file("/w/dot.png", avif);
        yield* world.state("/w/dot.png", image("/w/dot.png", avif.length, "v2"));
        yield* settled(() => imgOf(element)?.getAttribute("src") !== first);
        const second = imgOf(element)?.getAttribute("src") ?? "";
        expect(live.get(second)?.type).toBe("image/avif");
        expect(revoked).toStrictEqual([first]);
        expect([...live.keys()]).toStrictEqual([second]);
      }),
  );

  it.effect("types a BMP and an ICO by their bytes whatever the name, and an SVG by its name", () =>
    Effect.gen(function* () {
      const { live } = yield* browser;
      const world = yield* disk;
      const types: Array<string> = [];
      for (const [path, bytes, content] of [
        ["/w/a.dat", bmp(), "image"],
        ["/w/b.dat", ico(), "image"],
        ["/w/c.SVG", new TextEncoder().encode("<svg/>"), "text"],
        ["/w/d.svg", png, "image"],
      ] as const) {
        yield* world.file(path, bytes);
        yield* world.state(path, image(path, bytes.length, "v1", content));
        const { element } = yield* show({ path }, world);
        yield* settled(() => imgOf(element) !== null);
        types.push(live.get(imgOf(element)?.getAttribute("src") ?? "")?.type ?? "");
      }
      expect(types).toStrictEqual(["image/bmp", "image/x-icon", "image/svg+xml", "image/png"]);
    }),
  );

  it.effect("keeps the old image on screen while it reads a changed file", () =>
    Effect.gen(function* () {
      yield* browser;
      const world = yield* disk;
      yield* world.file("/w/dot.png", png);
      yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
      const { element } = yield* show({ path: "/w/dot.png" }, world);
      yield* settled(() => imgOf(element) !== null);
      const before = imgOf(element)?.getAttribute("src");
      world.hold(true);
      yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v2"));
      yield* settled(() => world.held.length === 1);
      expect(imgOf(element)?.getAttribute("src")).toBe(before);
      yield* nth(world.held, 0).answer(Uint8Array.from([...png.slice(0, -1), 9]));
      yield* settled(() => imgOf(element)?.getAttribute("src") !== before);
      expect(imgOf(element)).not.toBe(null);
    }),
  );

  it.effect(
    "asks for what follows the bytes it drew when a picture grows, and draws the file's bytes",
    () =>
      Effect.gen(function* () {
        const { live } = yield* browser;
        const world = yield* disk;
        const grown = Uint8Array.from([...png, 1, 2, 3]);
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => imgOf(element) !== null);
        const before = imgOf(element)?.getAttribute("src");

        yield* world.file("/w/dot.png", grown);
        yield* world.state("/w/dot.png", image("/w/dot.png", grown.length, "v2"));
        yield* settled(() => imgOf(element)?.getAttribute("src") !== before);
        expect(world.reads.map(({ known }) => known)).toStrictEqual([
          undefined,
          { hash: sha256Of(png), length: png.length },
        ]);
        const drawn = live.get(imgOf(element)?.getAttribute("src") ?? "");
        expect(
          new Uint8Array(
            yield* Effect.promise(async () => (await drawn?.arrayBuffer()) ?? new ArrayBuffer(0)),
          ),
        ).toStrictEqual(grown);
      }),
  );

  it.effect(
    "says a picture cannot be shown when the browser cannot decode all of it, with no image left, and draws a good version that follows",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => imgOf(element) !== null);

        yield* world.file("/w/dot.png", cutPng);
        yield* world.state("/w/dot.png", image("/w/dot.png", cutPng.length, "v2"));
        yield* settled(() => element.textContent?.includes(said) === true);
        expect(imgOf(element)).toBe(null);
        expect(element.querySelector('[role="alert"]')?.textContent).toBe(said);

        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v3"));
        yield* settled(() => imgOf(element) !== null);
        expect(element.textContent).not.toContain(said);
      }),
  );

  it.effect(
    "keeps the picture on screen for 3 seconds when a new version of it is cut, and says nothing when a whole one follows",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => imgOf(element) !== null);

        yield* world.file("/w/dot.png", cutPng);
        yield* world.state("/w/dot.png", image("/w/dot.png", cutPng.length, "v2"));
        yield* settled(() => world.reads.length === 2);
        yield* TestClock.adjust("2 seconds");
        yield* quiet;
        expect(imgOf(element)).not.toBe(null);
        expect(element.textContent).not.toContain(said);

        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v3"));
        yield* settled(() => world.reads.length === 3);
        yield* TestClock.adjust("5 seconds");
        yield* quiet;
        expect(imgOf(element)).not.toBe(null);
        expect(element.textContent).not.toContain(said);

        yield* world.file("/w/dot.png", cutPng);
        yield* world.state("/w/dot.png", image("/w/dot.png", cutPng.length, "v4"));
        yield* settled(() => element.textContent?.includes(said) === true);
        expect(imgOf(element)).toBe(null);
      }),
  );

  it.effect("says a picture that is damaged when it is first opened cannot be shown at once", () =>
    Effect.gen(function* () {
      yield* browser;
      const world = yield* disk;
      yield* world.file("/w/dot.png", cutPng);
      yield* world.state("/w/dot.png", image("/w/dot.png", cutPng.length, "v1"));
      const start = yield* Clock.currentTimeMillis;
      const { element } = yield* show({ path: "/w/dot.png" }, world);
      yield* settled(() => element.textContent?.includes(said) === true);
      expect((yield* Clock.currentTimeMillis) - start).toBeLessThan(500);
    }),
  );

  it.effect(
    "says a PNG without its IEND chunk cannot be shown, though the browser decodes it",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        const noEnd = png.slice(0, -12);
        yield* world.file("/w/cut.png", noEnd);
        yield* world.state("/w/cut.png", image("/w/cut.png", noEnd.length));
        const { element } = yield* show({ path: "/w/cut.png" }, world);
        yield* settled(() => element.textContent?.includes(said) === true);
        expect(imgOf(element)).toBe(null);
      }),
  );

  it.effect(
    "judges a PNG and a JPEG by their structure: bytes after the end are fine, a cut one or one whose thumbnail is whole is not",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        const segment = (marker: number, body: ReadonlyArray<number>) => [
          0xff,
          marker,
          0,
          body.length + 2,
          ...body,
        ];
        const thumbnail = segment(0xe1, [1, 2, 0xff, 0xd9, 3]);
        const head = [0xff, 0xd8, ...thumbnail, ...segment(0xda, [1, 2])];
        const files = {
          "whole.jpg": [...head, 5, 0xff, 0, 6, 0xff, 0xd9],
          "trailer.jpg": [...head, 5, 0xff, 0xd9, 9, 9, 0xff, 0xd9, 0xff, 7, 7, 7],
          "stray.jpg": [
            0xff,
            0xd8,
            ...thumbnail,
            0x11,
            0x22,
            0x33,
            ...segment(0xda, [1, 2]),
            5,
            0xff,
            0xd9,
          ],
          "thumb-cut.jpg": [...head, 5, 0xff, 0, 6],
          "no-scan.jpg": [0xff, 0xd8, ...thumbnail],
          "trailer.png": [...png, 7, 7, 7, 7, 7],
        };
        const bytes = (name: keyof typeof files) => Uint8Array.from(files[name]);
        for (const name of Object.keys(files) as Array<keyof typeof files>) {
          yield* world.file(`/w/${name}`, bytes(name));
          yield* world.state(`/w/${name}`, image(`/w/${name}`, bytes(name).length));
        }
        const shown = new Map<string, boolean>();
        for (const name of Object.keys(files)) {
          const { element } = yield* show({ path: `/w/${name}` }, world);
          yield* settled(
            () => imgOf(element) !== null || element.textContent?.includes(said) === true,
          );
          shown.set(name, imgOf(element) !== null);
        }
        expect(Object.fromEntries(shown)).toStrictEqual({
          "whole.jpg": true,
          "trailer.jpg": true,
          "stray.jpg": true,
          "thumb-cut.jpg": false,
          "no-scan.jpg": false,
          "trailer.png": true,
        });
      }),
  );

  it.effect("judges an SVG by whether the browser loads it", () =>
    Effect.gen(function* () {
      yield* browser;
      const world = yield* disk;
      const good = new TextEncoder().encode("<svg/>");
      const broken = new TextEncoder().encode("<svg><broken");
      yield* world.file("/w/a.svg", good);
      yield* world.state("/w/a.svg", image("/w/a.svg", good.length, "v1", "text"));
      yield* world.file("/w/b.svg", broken);
      yield* world.state("/w/b.svg", image("/w/b.svg", broken.length, "v1", "text"));
      const a = yield* show({ path: "/w/a.svg" }, world);
      const b = yield* show({ path: "/w/b.svg" }, world);
      yield* settled(() => imgOf(a.element) !== null);
      yield* settled(() => b.element.textContent?.includes(said) === true);
      expect(imgOf(b.element)).toBe(null);
    }),
  );

  it.effect(
    "says pico is away over the picture, loads it again when pico is back, and says why a read failed",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        yield* world.file("/w/dot.png", png);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v1"));
        const { element } = yield* show({ path: "/w/dot.png" }, world);
        yield* settled(() => imgOf(element) !== null);
        const before = imgOf(element)?.getAttribute("src");

        world.away(true);
        yield* world.file("/w/dot.png", Uint8Array.from([...png, 5]));
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length + 1, "v2"));
        yield* settled(
          () =>
            element.textContent?.includes(
              "pico is not connected. This is the copy kept on this device and may not be the latest.",
            ) === true,
        );
        expect(imgOf(element)?.getAttribute("src")).toBe(before);

        world.away(false);
        yield* TestClock.adjust("1 second");
        yield* settled(() => imgOf(element)?.getAttribute("src") !== before);
        expect(element.textContent).not.toContain("pico is not connected");

        world.hold(true);
        yield* world.state("/w/dot.png", image("/w/dot.png", png.length, "v3"));
        yield* settled(() => world.held.length === 1);
        yield* nth(world.held, 0).answer({
          _tag: "Failed",
          message: "permission denied",
        });
        yield* settled(
          () =>
            element.textContent?.includes(
              "This copy could not be checked: permission denied. It may not be the latest.",
            ) === true,
        );
      }),
  );

  it.effect("says an image over 20 MiB is not shown, and does not read it", () =>
    Effect.gen(function* () {
      yield* browser;
      const world = yield* disk;
      yield* world.state("/w/huge.png", image("/w/huge.png", readLimit + 1));
      const { element } = yield* show({ path: "/w/huge.png" }, world);
      yield* settled(() => element.textContent?.includes("so it is not shown") === true);
      expect(element.textContent).toContain(
        "This image is 21 MB, more than 21 MB, so it is not shown.",
      );
      expect(world.reads).toStrictEqual([]);
    }),
  );

  it.effect(
    "offers a file named .svg as an image first and, when it is text, as text second, and as text first at a line",
    () =>
      Effect.gen(function* () {
        yield* browser;
        const world = yield* disk;
        const svg = new TextEncoder().encode("<svg>\n<g/>\n<g/>\n</svg>\n");
        yield* world.file("/w/harbor.svg", svg);
        yield* world.state("/w/harbor.svg", image("/w/harbor.svg", svg.length, "v1", "text"));
        yield* world.file("/w/harbor.txt", svg);
        yield* world.state("/w/harbor.txt", image("/w/harbor.txt", svg.length, "v1", "text"));

        const plain = yield* show({ path: "/w/harbor.svg" }, world);
        yield* settled(() => imgOf(plain.element) !== null);
        expect(labels(plain.element)).toStrictEqual([
          "pico/files-ui · image",
          "pico/files-ui · text",
        ]);
        expect(checked(plain.element)).toBe("pico/files-ui · image");
        click(plain.element.querySelector('[role="radio"][aria-checked="false"]'));
        yield* settled(() => plain.element.querySelector("pre") !== null);
        expect(plain.element.textContent).toContain("<g/>");

        const aimed = yield* show({ path: "/w/harbor.svg", line: { from: 3, to: 3 } }, world);
        yield* settled(() => aimed.element.querySelector("[data-lines]") !== null);
        expect(checked(aimed.element)).toBe("pico/files-ui · text");

        const wide = Uint8Array.of(0xff, 0xfe, 0x3c, 0, 0x73, 0, 0x76, 0, 0x67, 0, 0x3e, 0);
        yield* world.file("/w/harbor16.svg", wide);
        yield* world.state(
          "/w/harbor16.svg",
          image("/w/harbor16.svg", wide.length, "v1", "binary"),
        );
        const utf16 = yield* show({ path: "/w/harbor16.svg" }, world);
        yield* settled(() => imgOf(utf16.element) !== null);
        expect(labels(utf16.element)).toStrictEqual([]);

        const other = yield* show({ path: "/w/harbor.txt" }, world);
        yield* settled(() => other.element.querySelector("pre") !== null);
        expect(labels(other.element)).toStrictEqual([]);
      }),
  );

  it.effect("draws changed bytes whose kept copy was read at the version the file has now", () =>
    Effect.gen(function* () {
      yield* browser;
      const kept = new Map([
        ["/w/a.png", new Map([["bytes", { meta: sha256Of(png), data: png, began: 1 }]])],
      ]);
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.png", avif);
      yield* world.state("/w/a.png", image("/w/a.png", avif.length, "v2"));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.png" }, world);
      yield* settled(() => world.held.length === 1 && imgOf(element) !== null);
      const before = imgOf(element)?.getAttribute("src");
      yield* nth(world.held, 0).answer(avif);
      yield* settled(() => imgOf(element)?.getAttribute("src") !== before);
      expect(imgOf(element)).not.toBe(null);
    }),
  );
});
