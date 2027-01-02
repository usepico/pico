// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import { drawn, plain, quarters, turned } from "@usepico/images/testing";
import { watched, withFilesUi } from "../test/files-ui.ts";
import {
  avif,
  avifByCompatibleBrand,
  bmp,
  ftyp,
  heic,
  ico,
  mp4,
  pdf,
  withBytes,
} from "../test/pictures.ts";

const first = (path: string) =>
  Effect.gen(function* () {
    const watch = yield* watched(path);
    return yield* watch.next(0, "1 second", () => true);
  });

it.live("reads ~/ from the daemon's home, and says a relative path is unreadable", () =>
  withFilesUi(({ home }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${home}/x`, "hi\n"));
      expect(yield* first("~/x")).toMatchObject({
        _tag: "Found",
        file: { path: `${home}/x`, size: 3, content: "text" },
      });
      expect(yield* first("x/y")).toStrictEqual({
        _tag: "Unreadable",
        reason: "it is a relative path; give an absolute path or one starting with ~/",
      });
    }),
  ),
);

it.live(
  "tells an image, a binary file, a folder, a link to a folder, a dangling link and a file it may not read",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const png = yield* drawn(plain(1, 1));
        yield* Effect.promise(async () => {
          await writeFile(`${dir}/p.png`, png);
          await writeFile(`${dir}/b.bin`, new Uint8Array([104, 105, 0, 33]));
          await mkdir(`${dir}/d`);
          await symlink(`${dir}/d`, `${dir}/to-d`);
          await symlink(`${dir}/none`, `${dir}/dangling`);
          await writeFile(`${dir}/locked`, "secret");
          await chmod(`${dir}/locked`, 0o000);
        });
        expect(yield* first(`${dir}/p.png`)).toMatchObject({
          file: { kind: "file", size: png.length, content: "image" },
        });
        expect(yield* first(`${dir}/b.bin`)).toMatchObject({
          file: { size: 4, content: "binary" },
        });
        expect(yield* first(`${dir}/to-d`)).toStrictEqual({
          _tag: "Found",
          file: { kind: "directory", path: `${dir}/to-d` },
        });
        expect(yield* first(`${dir}/dangling`)).toStrictEqual({
          _tag: "Missing",
        });
        expect(yield* first(`${dir}/locked`)).toStrictEqual({
          _tag: "Unreadable",
          reason: "permission denied",
        });
      }),
    ),
);

it.live("answers a named pipe at once instead of waiting for a writer", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      Bun.spawnSync(["mkfifo", `${dir}/pipe`]);
      expect(yield* first(`${dir}/pipe`)).toMatchObject({ _tag: "Unreadable" });
    }),
  ),
);

const encoded = (text: string) => new TextEncoder().encode(text);

const contentsOf = (files: ReadonlyArray<readonly [string, Uint8Array]>) =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        Promise.all(files.map(([name, bytes]) => writeFile(`${dir}/${name}`, bytes))),
      );
      const found = yield* Effect.forEach(files, ([name]) =>
        first(`${dir}/${name}`).pipe(
          Effect.map((state) =>
            state._tag === "Found" && state.file.kind === "file" ? state.file.content : state._tag,
          ),
        ),
      );
      return Object.fromEntries(files.map(([name], at) => [name, found[at]]));
    }),
  );

it.live("tells AVIF, BMP and ICO files as images by their bytes, whatever their names", () =>
  Effect.gen(function* () {
    expect(
      yield* contentsOf([
        ["a.avif", avif],
        ["b.dat", avifByCompatibleBrand],
        ["c.bmp", bmp()],
        ["d.bmp", bmp(12)],
        ["e.ico", ico()],
        ["f.ico", ico(3)],
        ["i.ico", ico(1, { reserved: 255, bits: 0 })],
        ["g.txt", bmp(124)],
        ["h.avifs", ftyp("avis", "avis", "msf1")],
      ]),
    ).toStrictEqual({
      "a.avif": "image",
      "b.dat": "image",
      "c.bmp": "image",
      "d.bmp": "image",
      "e.ico": "image",
      "f.ico": "image",
      "i.ico": "image",
      "g.txt": "image",
      "h.avifs": "image",
    });
  }),
);

it.live(
  "does not take a HEIC file, an MP4 file, a file that only starts like a BMP or an ICO, or text that starts with BM for a picture",
  () =>
    Effect.gen(function* () {
      expect(
        yield* contentsOf([
          ["a.heic", heic],
          ["b.mp4", mp4],
          ["c.txt", encoded("BMW is a car maker. It builds cars in several countries.")],
          ["d.csv", encoded("BM,1,2,3\n".repeat(8))],
          ["e.bmp", bmp(41)],
          ["f.bmp", bmp(40, 2)],
          ["g.bmp", bmp(12, 2)],
          ["h.ico", ico(0)],
          ["i.ico", ico(1, { bits: 3 })],
          ["j.ico", ico(2, { offset: 6 })],
          ["k.bin", Uint8Array.from([0, 0, 1, 0, 1, 0])],
          ["m.avif", withBytes(avif, 4, ..."free".split("").map((c) => c.charCodeAt(0)))],
          ["n.avif", withBytes(avif, 0, 0, 0, 0, 8)],
          ["o.bmp", withBytes(bmp(), 0, 0x41)],
          ["p.ico", ico(1, { type: 2 })],
          ["q.ico", ico(1, { planes: 2 })],
          ["r.ico", ico(1, { size: 0 })],
          ["l.txt", encoded("ftyp avif in the middle of text, and not a box at all\n")],
        ]),
      ).toStrictEqual({
        "a.heic": "binary",
        "b.mp4": "binary",
        "c.txt": "text",
        "d.csv": "text",
        "e.bmp": "binary",
        "f.bmp": "binary",
        "g.bmp": "binary",
        "h.ico": "binary",
        "i.ico": "binary",
        "j.ico": "binary",
        "k.bin": "binary",
        "l.txt": "text",
        "m.avif": "binary",
        "n.avif": "binary",
        "o.bmp": "binary",
        "p.ico": "binary",
        "q.ico": "binary",
        "r.ico": "binary",
      });
    }),
);

it.live(
  "tells a PDF as binary also without a NUL byte, and a text that mentions %PDF- later as text",
  () =>
    Effect.gen(function* () {
      expect(
        yield* contentsOf([
          ["a.pdf", pdf()],
          ["b.pdf", pdf("%PDF-1.7\n" + "plain text only ".repeat(40))],
          ["c.txt", encoded("notes\nabout the file format\nit starts with %PDF-1.7\n")],
          ["d.txt", encoded(" %PDF-1.7 after a space\n")],
          ["e.svg", encoded('<svg xmlns="http://www.w3.org/2000/svg"/>\n')],
        ]),
      ).toStrictEqual({
        "a.pdf": "binary",
        "b.pdf": "binary",
        "c.txt": "text",
        "d.txt": "text",
        "e.svg": "text",
      });
    }),
);

const dimensionsOfFiles = (files: ReadonlyArray<readonly [string, Uint8Array]>) =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        Promise.all(files.map(([name, bytes]) => writeFile(`${dir}/${name}`, bytes))),
      );
      const found = yield* Effect.forEach(files, ([name]) =>
        first(`${dir}/${name}`).pipe(
          Effect.map((state) =>
            state._tag === "Found" && state.file.kind === "file"
              ? (state.file.dimensions ?? null)
              : state._tag,
          ),
        ),
      );
      return Object.fromEntries(files.map(([name], at) => [name, found[at]]));
    }),
  );

const padded = (jpeg: Uint8Array, length: number) => {
  const segment = new Uint8Array(4 + length);
  segment.set([0xff, 0xe1, (length + 2) >> 8, (length + 2) & 255]);
  return Uint8Array.from([...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)]);
};

it.live(
  "gives the size a raster picture shows at, as EXIF turns it, also when the EXIF block is longer than the 8 KiB the content is told from, and none for a picture it cannot measure",
  () =>
    Effect.gen(function* () {
      const jpeg = yield* drawn(quarters(30, 10), "jpeg");
      expect(
        yield* dimensionsOfFiles([
          ["a.png", yield* drawn(plain(16, 24))],
          ["b.jpg", jpeg],
          ["c.jpg", turned(jpeg, 6)],
          ["d.jpg", padded(turned(jpeg, 8), 20_000)],
          ["e.webp", yield* drawn(plain(7, 5), "webp")],
          [
            "f.gif",
            Uint8Array.fromBase64(
              "R0lGODdhEAAQAIEAAPDIeDx4vgAAAAAAACwAAAAAEAAQAEAINgADCBxIsKBBgQAAHDyYcCHChBAjOgzQcOLAig4jSrTIsaNBjBZBThT5USNJiiYhFkyp0SPBgAA7",
            ),
          ],
          ["g.ico", ico()],
          ["h.png", (yield* drawn(plain(16, 24))).subarray(0, 12)],
          ["i.txt", encoded("not a picture")],
          ["j.bin", new Uint8Array([0, 1, 2])],
        ]),
      ).toStrictEqual({
        "a.png": { width: 16, height: 24 },
        "b.jpg": { width: 30, height: 10 },
        "c.jpg": { width: 10, height: 30 },
        "d.jpg": { width: 10, height: 30 },
        "e.webp": { width: 7, height: 5 },
        "f.gif": { width: 16, height: 16 },
        "g.ico": null,
        "h.png": null,
        "i.txt": null,
        "j.bin": null,
      });
    }),
);

it.live(
  "gives the size of an SVG as Chromium lays it out, and none when its root is empty or sized by the font",
  () =>
    Effect.gen(function* () {
      const svg = (attributes: string, before = "") =>
        encoded(
          `<?xml version="1.0"?>${before}<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect/></svg>`,
        );
      expect(
        yield* dimensionsOfFiles([
          ["a.svg", svg('width="120" height="40"')],
          ["b.svg", svg('width="1in" height="12pt" viewBox="0 0 1 1"')],
          ["c.svg", svg('viewBox="0 0 300 100"')],
          ["d.svg", svg('width="150" viewBox="0 0 300 100"')],
          ["e.svg", svg('height="50" viewBox="0, 0, 300, 100"', "<!-- a > b -->")],
          ["f.svg", svg('width="100%" height="50%" viewBox="0 0 30 20"')],
          ["g.svg", svg('width="50"')],
          ["h.svg", svg("")],
          ["i.svg", svg('viewBox="0 0 0 5"')],
          ["k.svg", svg('height="50"')],
          ["l.svg", svg('viewBox="0 0 30 20"')],
          ["m.svg", svg('width="2em" height="1E2"')],
          ["n.svg", svg('width="2ex" height="20"')],
          ["o.svg", svg('width="0" height="20"')],
          ["p.svg", svg('width="50%" viewBox="0 0 30 20"')],
          ["q.svg", svg('width="50" viewBox="0 0 30px 20px"')],
          ["r.svg", svg('width="120" height="40"', `<!--${"x".repeat(9000)}-->`)],
          ["s.svg", svg('width="120" height="40"', '<!-- <svg width="9" height="9"> -->')],
          [
            "t.svg",
            svg('width="120" height="40"', `<!-- <svg width="9" height="9">${"x".repeat(9000)}-->`),
          ],
          ["u.svg", svg('aria-label="a > b" width="120" height="40"')],
          ["v.svg", svg("width='1e400' height=\"20\"")],
          ["w.svg", svg('aria-label="x width=\'5\' y" width="120" height="40"')],
          ["x.svg", svg('width="120" height="40"', '<!-- a > <svg width="9" height="9"> -->')],
          ["j.txt", svg('width="120" height="40"')],
        ]),
      ).toStrictEqual({
        "a.svg": { width: 120, height: 40 },
        "b.svg": { width: 96, height: 16 },
        "c.svg": { width: 300, height: 100 },
        "d.svg": { width: 150, height: 50 },
        "e.svg": { width: 150, height: 50 },
        "f.svg": { width: 225, height: 150 },
        "g.svg": { width: 50, height: 150 },
        "h.svg": { width: 300, height: 150 },
        "i.svg": { width: 300, height: 150 },
        "k.svg": { width: 300, height: 50 },
        "l.svg": { width: 225, height: 150 },
        "m.svg": { width: 32, height: 100 },
        "n.svg": null,
        "o.svg": null,
        "p.svg": { width: 225, height: 150 },
        "q.svg": { width: 50, height: 150 },
        "r.svg": { width: 120, height: 40 },
        "s.svg": { width: 120, height: 40 },
        "t.svg": { width: 120, height: 40 },
        "u.svg": { width: 120, height: 40 },
        "v.svg": null,
        "w.svg": { width: 120, height: 40 },
        "x.svg": { width: 120, height: 40 },
        "j.txt": null,
      });
    }),
);

it.live("reads the root of an SVG in one pass, so that no 256 KiB file holds the daemon", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const size = 256 * 1024;
      const inputs = {
        comments: "<!--".repeat(size / 4),
        roots: "<svg ".repeat(size / 5),
        quotes: '<svg "'.repeat(size / 6),
        name: `<svg ${"a".repeat(size - 10)}>`,
        digits: `<svg width="${"1".repeat(32 * 1024 - 40)}" height="5"/>`,
        broken: `<svg bad <svg width="5" height="5"/>`,
        unended: `<!-- <svg width="5" height="5"/>`,
      };
      const found: Record<string, unknown> = {};
      for (const [name, text] of Object.entries(inputs)) {
        yield* Effect.promise(() =>
          writeFile(`${dir}/${name}.svg`, new TextEncoder().encode(text).subarray(0, size)),
        );
        const started = performance.now();
        const state = yield* first(`${dir}/${name}.svg`);
        expect(performance.now() - started, name).toBeLessThan(500);
        found[name] =
          state._tag === "Found" && state.file.kind === "file"
            ? (state.file.dimensions ?? null)
            : state._tag;
      }
      expect(found).toStrictEqual({
        comments: null,
        roots: null,
        quotes: null,
        name: null,
        digits: { width: 300, height: 5 },
        broken: null,
        unended: null,
      });
    }),
  ),
);
