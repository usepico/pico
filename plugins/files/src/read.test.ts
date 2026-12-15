import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { FilesApi } from "@pico/plugin-files/api";
import { called, resultsIn, said } from "../test/fake-anthropic.ts";
import {
  askAndWait,
  failureOf,
  listDir,
  readText,
  tempDir,
  withFiles,
  writeBytes,
  writeText,
} from "../test/files.ts";

const read = (input: typeof FilesApi.actions.read.input.Type) =>
  Actions.call(FilesApi.actions.read, input);

const lines = (count: number, line: (n: number) => string) =>
  Array.from({ length: count }, (_, at) => `${line(at + 1)}\n`).join("");

describe("read", () => {
  it.effect("shows the lines from offset, at most limit of them, and how to go on", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const text = "a\nb\nc\nd\ne\n";
      yield* writeText(`${dir}/w/f.txt`, text);
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          read({ path: "f.txt", offset: 2, limit: 2, cwd: `${dir}/w` }),
          read({ path: "f.txt", offset: 4, cwd: `${dir}/w` }),
          failureOf(read({ path: "f.txt", offset: 6, cwd: `${dir}/w` })),
          failureOf(read({ path: "f.txt", offset: 0, cwd: `${dir}/w` })),
        ]),
      );
      const tag = hashlineFileHash(text);
      expect(result).toStrictEqual([
        {
          path: `${dir}/w/f.txt`,
          tag,
          text: `[f.txt#${tag}]\n2:b\n3:c\n\n[showing lines 2-3 of 5; continue with offset=4]`,
        },
        { path: `${dir}/w/f.txt`, tag, text: `[f.txt#${tag}]\n4:d\n5:e` },
        "offset 6 is past the end of f.txt (5 lines)",
        expect.stringContaining("offset"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("cuts a file at 2000 lines or 30000 characters and says where to continue", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(
        `${dir}/many.txt`,
        lines(2500, (n) => `line ${n}`),
      );
      yield* writeText(
        `${dir}/wide.txt`,
        lines(100, (n) => `${n}`.padEnd(400, "x")),
      );
      yield* writeText(`${dir}/long.txt`, `${"y".repeat(40_000)}\nshort\n`);
      yield* writeText(`${dir}/last.txt`, `short\n${"z".repeat(40_000)}\n`);
      yield* writeText(`${dir}/exact.txt`, `${"e".repeat(29_981)}\nnext\n`);
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          read({ path: `${dir}/many.txt` }),
          read({ path: "wide.txt", cwd: dir }),
          read({ path: `${dir}/long.txt` }),
          read({ path: `${dir}/last.txt`, offset: 2 }),
          read({ path: "exact.txt", cwd: dir }),
        ]),
      );
      for (const { text } of result) expect(text.length).toBeLessThanOrEqual(30_000);
      expect([result[2]?.text.length, result[3]?.text.length]).toStrictEqual([30_000, 30_000]);
      const [many, wide, long, last, exact] = result.map(({ text }) => text.split("\n"));
      for (const [cut, letter, at, length, hint] of [
        [long, "y", 1, 40_000, "; continue with offset=2"],
        [last, "z", 2, 40_000, ""],
        [exact, "e", 1, 29_981, "; continue with offset=2"],
      ] as const) {
        const shown = (cut?.[1]?.length ?? 0) - `${at}:`.length;
        expect(cut?.[1]).toBe(`${at}:${letter.repeat(shown)}`);
        expect(cut?.slice(2)).toStrictEqual([
          "",
          `[line ${at} cut: ${shown} of ${length} characters shown${hint}]`,
        ]);
      }
      expect(many?.slice(1, 2001)).toStrictEqual(
        Array.from({ length: 2000 }, (_, at) => `${at + 1}:line ${at + 1}`),
      );
      expect(many?.slice(2001)).toStrictEqual([
        "",
        "[showing lines 1-2000 of 2500; continue with offset=2001]",
      ]);
      const row = (n: number) => `${n}:${`${n}`.padEnd(400, "x")}`;
      const rows = wide?.slice(1, -2) ?? [];
      expect(rows).toStrictEqual(Array.from({ length: rows.length }, (_, at) => row(at + 1)));
      expect([...(wide ?? []), row(rows.length + 1)].join("\n").length).toBeGreaterThan(30_000);
      expect(wide?.slice(-2)).toStrictEqual([
        "",
        `[showing lines 1-${rows.length} of 100; continue with offset=${rows.length + 1}]`,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails on a missing file, a directory, an image and a binary file, and changes no file",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/w`;
        const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        yield* writeText(`${cwd}/sub/keep.txt`, "keep\n");
        yield* writeBytes(`${cwd}/logo.png`, new Uint8Array(png));
        yield* writeBytes(`${cwd}/photo.jpg`, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]));
        yield* writeBytes(`${cwd}/anim.gif`, new TextEncoder().encode("GIF89a\u0001\u0001"));
        yield* writeBytes(
          `${cwd}/pic.webp`,
          new Uint8Array([...new TextEncoder().encode("RIFF"), 4, 0, 0, 0, 87, 69, 66, 80]),
        );
        yield* writeBytes(`${cwd}/data.bin`, new Uint8Array([0, 1, 2, 0, 255, 254, 0]));
        yield* writeText(`${cwd}/nul.txt`, "a\u0000b\n");
        const before = yield* listDir(cwd);
        const { result } = yield* withFiles(
          dir,
          Effect.forEach(
            [
              "gone.txt",
              "sub",
              "logo.png",
              "photo.jpg",
              "anim.gif",
              "pic.webp",
              "data.bin",
              "nul.txt",
            ],
            (path) => failureOf(read({ path, cwd })),
          ),
        );
        expect(result).toStrictEqual([
          "gone.txt does not exist. Check the path: a relative path starts at the working directory, and `~/` starts at the home directory.",
          "sub is a directory. Give the path of a file in it.",
          "logo.png cannot be read as text: it is a PNG image.",
          "photo.jpg cannot be read as text: it is a JPEG image.",
          "anim.gif cannot be read as text: it is a GIF image.",
          "pic.webp cannot be read as text: it is a WebP image.",
          "data.bin cannot be read as text: it is binary, or it is not readable.",
          "nul.txt cannot be read as text: it is binary, or it is not readable.",
        ]);
        expect(yield* listDir(cwd)).toStrictEqual(before);
        expect(yield* readText(`${cwd}/sub/keep.txt`)).toBe("keep\n");
      }).pipe(Effect.scoped),
  );

  it.effect("answers the model a failed tool result for an image", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeBytes(
        `${dir}/logo.png`,
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
      );
      const { bodies } = yield* withFiles(dir, askAndWait("look", dir), [
        [called("call_1", "read", { path: "logo.png" })],
        [said("好")],
      ]);
      expect(resultsIn(bodies[1])).toStrictEqual([
        {
          call: "call_1",
          failed: true,
          text: "read (pico/files/read) failed: logo.png cannot be read as text: it is a PNG image.",
        },
      ]);
    }).pipe(Effect.scoped),
  );

  // /dev/null comes first: before this check, reading /dev/zero never ends.
  it.effect("refuses a device without reading from it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { result } = yield* withFiles(
        dir,
        Effect.all([
          failureOf(read({ path: "/dev/null" })),
          failureOf(read({ path: "/dev/zero" })),
        ]),
      );
      expect(result).toStrictEqual([
        "/dev/null is not a regular file: it is a device, a FIFO or a socket.",
        "/dev/zero is not a regular file: it is a device, a FIFO or a socket.",
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("paths", () => {
  it.effect(
    "fails on a relative path without a cwd or with a relative cwd, reads ~/ under the homedir, and reads an absolute path wherever the cwd is",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/home/notes/x.txt`, "home\n");
        yield* writeText(`${dir}/elsewhere/y.txt`, "abs\n");
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            failureOf(read({ path: "y.txt" })),
            failureOf(read({ path: "y.txt", cwd: "elsewhere" })),
            read({ path: "~/notes/x.txt", cwd: `${dir}/w` }),
            read({ path: `${dir}/elsewhere/y.txt`, cwd: `${dir}/home` }),
          ]),
        );
        expect(result).toStrictEqual([
          "y.txt is a relative path, and this call has no working directory; give an absolute path or one starting with `~/`.",
          "The working directory elsewhere is relative; give an absolute one or one starting with `~/`.",
          {
            path: `${dir}/home/notes/x.txt`,
            tag: hashlineFileHash("home\n"),
            text: `[${dir}/home/notes/x.txt#${hashlineFileHash("home\n")}]\n1:home`,
          },
          {
            path: `${dir}/elsewhere/y.txt`,
            tag: hashlineFileHash("abs\n"),
            text: `[${dir}/elsewhere/y.txt#${hashlineFileHash("abs\n")}]\n1:abs`,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("reads ~/ under the homedir the kernel hands pico/files, not under HOME", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/home/notes.txt`, "from the homedir\n");
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const before = Bun.env.HOME;
          Bun.env.HOME = `${dir}/elsewhere`;
          return before;
        }),
        (before) =>
          Effect.sync(() => {
            if (before === undefined) delete Bun.env.HOME;
            else Bun.env.HOME = before;
          }),
      );
      const { result } = yield* withFiles(dir, read({ path: "~/notes.txt" }));
      expect(result).toMatchObject({
        path: `${dir}/home/notes.txt`,
        text: expect.stringMatching(/\n1:from the homedir$/u),
      });
    }).pipe(Effect.scoped),
  );
});
