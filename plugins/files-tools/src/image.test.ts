import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  animatedWebp,
  cgbi,
  colours,
  drawn,
  gif,
  miscounted,
  photo,
  plain,
  quarters,
} from "@usepico/images/testing";
import { called, imagesIn, resultsIn, said, toolSchemasIn } from "@usepico/pi-providers/testing";
import {
  ask,
  askAndWait,
  createS1,
  failureOf,
  listDir,
  read,
  readImage,
  removeFile,
  S1,
  tempDir,
  runEnds,
  toolResults,
  until,
  withFiles,
  writeBytes,
  writeText,
} from "../test/files-tools.ts";

const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];
const blue = [0, 0, 255, 255];
const white = [255, 255, 255, 255];

const jsonOf = (value: unknown) => JSON.stringify(value);

const quartered = [red, green, blue, white];

// The one image a request sends, which must be the only one.
const onlyImageIn = (body: unknown) => {
  const [image = expect.fail("the request sends no image"), ...others] = imagesIn(body);
  expect(others).toStrictEqual([]);
  return image;
};

const sizeOf = (image: Uint8Array) =>
  Effect.map(
    Effect.promise(() => new Bun.Image(image).metadata()),
    ({ width, height }) => [width, height],
  );

describe("read on an image", () => {
  it.effect(
    "shows the model the image beside a line with its format and size, and stores a reference to the file pico/images keeps",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/proj`;
        yield* writeText(`${cwd}/notes.txt`, "printer\n");
        yield* writeBytes(`${cwd}/shot.png`, yield* drawn(quarters(800, 600)));
        const { result: entries, bodies } = yield* withFiles(dir, askAndWait("look", cwd), [
          [called("call_1", "read", { path: "shot.png" })],
          [said("好")],
        ]);
        const { call, mime, data, hash } = onlyImageIn(bodies[1]);
        expect({ call, mime }).toStrictEqual({ call: "call_1", mime: "image/png" });
        expect(yield* sizeOf(data)).toStrictEqual([800, 600]);
        expect(yield* colours(data)).toStrictEqual(quartered);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: "PNG image, 800x600",
            action: "pico/files-tools/read",
            output: { path: `${cwd}/shot.png` },
            images: [{ session: S1, hash, mime: "image/png", width: 800, height: 600 }],
          },
        ]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: "PNG image, 800x600" },
        ]);
        expect(yield* listDir(`${dir}/data/images`)).toStrictEqual([S1, `${S1}/${hash}`]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends a JPEG, a GIF and a WebP, each as the PNG or JPEG its media type names", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const files = {
        jpg: yield* drawn(quarters(64, 48), "jpeg"),
        webp: yield* drawn(quarters(64, 48), "webp"),
        gif,
      };
      yield* writeText(`${dir}/w/notes.txt`, "printer\n");
      for (const [type, bytes] of Object.entries(files))
        yield* writeBytes(`${dir}/w/shot.${type}`, bytes);
      const { result: entries, bodies } = yield* withFiles(dir, askAndWait("look", `${dir}/w`), [
        Object.keys(files).map((type) => called(type, "read", { path: `shot.${type}` })),
        [said("好")],
      ]);
      const sent = yield* Effect.forEach(imagesIn(bodies[1]), ({ call, mime, data }) =>
        Effect.gen(function* () {
          const { format } = yield* Effect.promise(() => new Bun.Image(data).metadata());
          expect(mime).toBe(`image/${format}`);
          expect(["image/png", "image/jpeg"]).toContain(mime);
          return [call, yield* colours(data)];
        }),
      );
      expect(sent).toStrictEqual([
        ["jpg", quartered],
        ["webp", quartered],
        ["gif", [red, red, red, red]],
      ]);
      expect(resultsIn(bodies[1])).toStrictEqual([
        { call: "jpg", failed: false, text: "JPEG image, 64x48" },
        { call: "webp", failed: false, text: "WebP image, 64x48" },
        { call: "gif", failed: false, text: "GIF image, 16x8" },
      ]);
      const hashes = imagesIn(bodies[1]).map(({ hash }) => hash);
      expect(toolResults(entries)).toMatchObject(hashes.map((hash) => ({ images: [{ hash }] })));
      expect(yield* listDir(`${dir}/data/images`)).toStrictEqual(
        [S1, ...hashes.map((hash) => `${S1}/${hash}`)].toSorted(),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a 3000x2000 PNG of several MB at 1568x1045 in at most 500 KB, and its entry stays under 2 KB",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(photo(3000, 2000));
        expect(png.length).toBeGreaterThan(3_000_000);
        yield* writeText(`${dir}/w/notes.txt`, "printer\n");
        yield* writeBytes(`${dir}/w/big.png`, png);
        const { result: entries, bodies } = yield* withFiles(dir, askAndWait("look", `${dir}/w`), [
          [called("call_1", "read", { path: "big.png" })],
          [said("好")],
        ]);
        const { data, hash } = onlyImageIn(bodies[1]);
        expect(data.length).toBeLessThanOrEqual(500 * 1024);
        expect(yield* sizeOf(data)).toStrictEqual([1568, 1045]);
        const row = jsonOf(toolResults(entries)[0]);
        expect(row).toContain(hash);
        expect(row.length).toBeLessThan(2048);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("is sent again when pico restarts before the run's next reply", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/w/notes.txt`, "printer\n");
      yield* writeBytes(`${dir}/w/shot.png`, yield* drawn(quarters(80, 60)));
      yield* withFiles(
        dir,
        Effect.andThen(
          ask("look", `${dir}/w`),
          until(S1, (entries) => toolResults(entries).length === 1),
        ),
        [[called("call_1", "read", { path: "shot.png" })]],
      );
      const { result: entries, bodies } = yield* withFiles(dir, until(S1, runEnds(1)), [
        [said("好")],
      ]);
      const { call, data, hash } = onlyImageIn(bodies[0]);
      expect(call).toBe("call_1");
      expect(yield* sizeOf(data)).toStrictEqual([80, 60]);
      expect(yield* colours(data)).toStrictEqual(quartered);
      expect(toolResults(entries)).toMatchObject([{ images: [{ hash }] }]);
      expect(yield* listDir(`${dir}/data/images`)).toStrictEqual([S1, `${S1}/${hash}`]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a line of text in its place when its file is gone, and the run goes on", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/w/notes.txt`, "printer\n");
      yield* writeBytes(`${dir}/w/shot.png`, yield* drawn(plain(80, 60)));
      yield* withFiles(
        dir,
        Effect.andThen(
          ask("look", `${dir}/w`),
          until(S1, (entries) => toolResults(entries).length === 1),
        ),
        [[called("call_1", "read", { path: "shot.png" })]],
      );
      const [folder, file, ...others] = yield* listDir(`${dir}/data/images`);
      expect([folder, others]).toStrictEqual([S1, []]);
      yield* removeFile(`${dir}/data/images/${file}`);
      const { result: entries, bodies } = yield* withFiles(dir, until(S1, runEnds(1)), [
        [said("好")],
      ]);
      expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      expect(imagesIn(bodies[0])).toStrictEqual([]);
      expect(resultsIn(bodies[0])).toStrictEqual([
        {
          call: "call_1",
          failed: false,
          text: "PNG image, 80x60[Image not sent: the image file is missing or damaged.]",
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends no image for a broken file, and the run goes on to the next reply", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const png = yield* drawn(plain(800, 600));
      const files = {
        half: png.subarray(0, png.length / 2),
        end: png.subarray(0, -6),
        sum: miscounted(png),
        icon: cgbi(png),
      };
      yield* writeText(`${dir}/w/notes.txt`, "printer\n");
      for (const [name, bytes] of Object.entries(files))
        yield* writeBytes(`${dir}/w/${name}.png`, bytes);
      const { result: entries, bodies } = yield* withFiles(dir, askAndWait("look", `${dir}/w`), [
        Object.keys(files).map((name) => called(name, "read", { path: `${name}.png` })),
        [said("好")],
      ]);
      expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      const undecodable = "the image could not be decoded";
      const reasons = {
        half: undecodable,
        end: undecodable,
        sum: undecodable,
        icon: "the image is an Apple CgBI PNG, which model providers reject",
      };
      expect(resultsIn(bodies[1])).toStrictEqual(
        Object.entries(reasons).map(([call, reason]) => ({
          call,
          failed: true,
          text: `read (pico/files-tools/read) failed: ${call}.png cannot be read as an image: ${reason}.`,
        })),
      );
      expect(imagesIn(bodies[1])).toStrictEqual([]);
      expect(yield* listDir(`${dir}/data/images`)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("is announced in read's description, and pico/images adds no tool of its own", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { bodies } = yield* withFiles(dir, askAndWait("hi", dir), [[said("好")]]);
      const tools = toolSchemasIn(bodies[0]);
      expect(tools.map(({ name }) => name)).toStrictEqual(["edit", "read", "write"]);
      expect(tools[1]?.description).toContain(
        "Also reads: PNG, JPEG, GIF and WebP images, shown as images.",
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the format and size of the file, and for a scaled image the size shown and how to map coordinates back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const files = {
          "wide.png": yield* drawn(plain(2352, 600)),
          "line.png": yield* drawn(plain(4000, 3)),
          "photo.jpg": yield* drawn(plain(64, 48), "jpeg"),
          "pic.webp": yield* drawn(plain(64, 48), "webp"),
          "anim.gif": gif,
        };
        yield* writeText(`${dir}/w/notes.txt`, "printer\n");
        for (const [name, bytes] of Object.entries(files))
          yield* writeBytes(`${dir}/w/${name}`, bytes);
        const { result } = yield* withFiles(
          dir,
          Effect.andThen(
            createS1(`${dir}/w`),
            Effect.forEach(Object.keys(files), (path) =>
              Effect.map(readImage({ path, cwd: `${dir}/w`, session: S1 }), ({ text }) => text),
            ),
          ),
        );
        expect(result).toStrictEqual([
          "PNG image, 2352x600, shown at 1568x400. Multiply coordinates by 1.5 to map to the original.",
          "PNG image, 4000x3, shown at 1568x1. Multiply x by 2.55 and y by 3 to map to the original.",
          "JPEG image, 64x48",
          "WebP image, 64x48",
          "GIF image, 16x8",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the path as given and the reason when pico/images refuses it, and keeps no file",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const png = yield* drawn(photo(200, 150));
        const large = new Uint8Array(20 * 1024 * 1024 + 2);
        large.set(png);
        yield* writeText(`${dir}/w/notes.txt`, "printer\n");
        yield* writeBytes(`${dir}/w/cut.png`, png.subarray(0, png.length / 2));
        yield* writeBytes(`${dir}/w/miscounted.png`, miscounted(png));
        yield* writeBytes(`${dir}/w/anim.webp`, animatedWebp);
        yield* writeBytes(`${dir}/w/icon.png`, cgbi(png));
        yield* writeBytes(`${dir}/w/large.png`, large);
        const { result } = yield* withFiles(
          dir,
          Effect.andThen(
            createS1(`${dir}/w`),
            Effect.forEach(
              ["./cut.png", "miscounted.png", "anim.webp", "icon.png", "large.png"],
              (path) => failureOf(read({ path, cwd: `${dir}/w`, session: S1 })),
            ),
          ),
        );
        expect(result).toStrictEqual([
          "./cut.png cannot be read as an image: the image could not be decoded.",
          "miscounted.png cannot be read as an image: the image could not be decoded.",
          "anim.webp cannot be read as an image: the image is an animated WebP, which pico cannot decode; convert it to PNG first.",
          "icon.png cannot be read as an image: the image is an Apple CgBI PNG, which model providers reject.",
          "large.png cannot be read as an image: the image is larger than 20 MiB.",
        ]);
        expect(yield* listDir(`${dir}/data/images`)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
