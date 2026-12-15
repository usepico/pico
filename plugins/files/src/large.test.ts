import { describe, expect, it } from "@effect/vitest";
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { FilesApi } from "@pico/plugin-files/api";
import { failureOf, readText, tempDir, withFiles, writeBytes, writeText } from "../test/files.ts";

const read = (input: typeof FilesApi.actions.read.input.Type) =>
  Actions.call(FilesApi.actions.read, input);

const edit = (input: typeof FilesApi.actions.edit.input.Type) =>
  Actions.call(FilesApi.actions.edit, input);

const write = (input: typeof FilesApi.actions.write.input.Type) =>
  Actions.call(FilesApi.actions.write, input);

const numbered = (count: number) =>
  Array.from({ length: count }, (_, at) => `line ${at + 1}\n`).join("");

const tagged = /^\[huge\.log#(?<tag>[0-9A-F]{4})\]$/u;

describe("a file larger than 4 MiB", () => {
  it.effect("reads its first lines with a hint to continue", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const text = "short line\n".repeat(400_000);
      yield* writeText(`${dir}/big.log`, text);
      const { result } = yield* withFiles(
        dir,
        read({ path: "big.log", offset: 1, limit: 10, cwd: dir, session: "s1" }),
      );
      const tag = hashlineFileHash(text);
      const rows = Array.from({ length: 10 }, (_, at) => `${at + 1}:short line`);
      expect(result).toStrictEqual({
        path: `${dir}/big.log`,
        tag,
        text: `[big.log#${tag}]\n${rows.join("\n")}\n\n[showing lines 1-10; continue with offset=11]`,
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads a page from its middle, a last page that names its line count, CRLF and BOM files as LF text, and fails past its end",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const text = numbered(500_000);
        yield* writeText(`${dir}/big.log`, text);
        yield* writeText(`${dir}/crlf.log`, "abcde\r\n".repeat(700_000));
        yield* writeText(`${dir}/bom.log`, `\uFEFF${"short line\n".repeat(400_000)}`);
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            read({ path: "big.log", offset: 250_000, limit: 3, cwd: dir }),
            read({ path: "big.log", offset: 250_000, cwd: dir }),
            read({ path: "big.log", offset: 499_999, cwd: dir }),
            failureOf(read({ path: "big.log", offset: 500_001, cwd: dir })),
            read({ path: "crlf.log", offset: 28_086, limit: 3, cwd: dir }),
            read({ path: "bom.log", limit: 1, cwd: dir }),
          ]),
        );
        const tag = hashlineFileHash(text);
        const [middle, wide, end, past, crlf, bom] = result;
        expect(middle?.text).toBe(
          `[big.log#${tag}]\n250000:line 250000\n250001:line 250001\n250002:line 250002\n\n[showing lines 250000-250002; continue with offset=250003]`,
        );
        const rows = wide?.text.split("\n") ?? [];
        const shown = rows.length - 3;
        expect(wide?.text.length).toBeLessThanOrEqual(30_000);
        expect(rows.slice(1, -2)).toStrictEqual(
          Array.from({ length: shown }, (_, at) => `${250_000 + at}:line ${250_000 + at}`),
        );
        expect(`${wide?.text}\n${250_000 + shown}:line ${250_000 + shown}`.length).toBeGreaterThan(
          30_000,
        );
        expect(rows.slice(-2)).toStrictEqual([
          "",
          `[showing lines 250000-${250_000 + shown - 1}; continue with offset=${250_000 + shown}]`,
        ]);
        expect(end?.text).toBe(`[big.log#${tag}]\n499999:line 499999\n500000:line 500000`);
        expect(past).toBe("offset 500001 is past the end of big.log (500000 lines)");
        expect(crlf?.text.split("\n").slice(1)).toStrictEqual([
          "28086:abcde",
          "28087:abcde",
          "28088:abcde",
          "",
          "[showing lines 28086-28088; continue with offset=28089]",
        ]);
        expect(bom?.text.split("\n").slice(1)).toStrictEqual([
          "1:short line",
          "",
          "[showing lines 1-1; continue with offset=2]",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails as binary on invalid UTF-8 or on a NUL byte up to the page it reads, and reads the lines before the NUL byte",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/nul.log`, `${"short line\n".repeat(400_000)}a\u0000b\n`);
        const bytes = new TextEncoder().encode("short line\n".repeat(400_000));
        bytes[5] = 0xff;
        yield* writeBytes(`${dir}/invalid.log`, bytes);
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            failureOf(read({ path: "nul.log", offset: 400_001, cwd: dir })),
            failureOf(read({ path: "invalid.log", offset: 1, limit: 1, cwd: dir })),
            read({ path: "nul.log", offset: 399_999, limit: 2, cwd: dir }),
          ]),
        );
        const [nul, invalid, before] = result;
        expect([nul, invalid]).toStrictEqual([
          "nul.log cannot be read as text: it is binary, or it is not readable.",
          "invalid.log cannot be read as text: it is binary, or it is not readable.",
        ]);
        expect(before?.text.split("\n").slice(1)).toStrictEqual([
          "399999:short line",
          "400000:short line",
          "",
          "[showing lines 399999-400000; continue with offset=400001]",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads the page before invalid UTF-8, also in the same chunk, and fails as binary from there",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const encoded = (text: string) => new TextEncoder().encode(text);
        const after = encoded(`ok\n${"a".repeat(4 * 1024 * 1024 + 100)}`);
        after[4] = 0xff;
        yield* writeBytes(`${dir}/after.log`, after);
        const next = encoded(`\uFEFFok\n${"a".repeat(4 * 1024 * 1024 + 100)}`);
        next[6] = 0xff;
        yield* writeBytes(`${dir}/next.log`, next);
        const lines = encoded("short line\n".repeat(400_000));
        const cut = new Uint8Array(lines.length + 1);
        cut.set(lines);
        cut[lines.length] = 0xe2;
        yield* writeBytes(`${dir}/cut.log`, cut);
        yield* writeText(`${dir}/wide.log`, "x\u20AC\u{1F600}\u00E9\n".repeat(400_000));
        const { result } = yield* withFiles(
          dir,
          Effect.all([
            read({ path: "after.log", offset: 1, limit: 1, cwd: dir }),
            failureOf(read({ path: "after.log", offset: 2, limit: 1, cwd: dir })),
            read({ path: "next.log", offset: 1, limit: 1, cwd: dir }),
            read({ path: "cut.log", offset: 399_999, limit: 2, cwd: dir }),
            failureOf(read({ path: "cut.log", offset: 400_001, cwd: dir })),
            read({ path: "wide.log", offset: 399_999, limit: 2, cwd: dir }),
          ]),
        );
        const [shown, binary, beforeNext, beforeCut, cutBinary, wide] = result;
        expect(shown?.text.split("\n").slice(1)).toStrictEqual([
          "1:ok",
          "",
          "[showing lines 1-1; continue with offset=2]",
        ]);
        expect(beforeNext?.text.split("\n").slice(1)).toStrictEqual([
          "1:ok",
          "",
          "[showing lines 1-1; continue with offset=2]",
        ]);
        expect(beforeCut?.text.split("\n").slice(1)).toStrictEqual([
          "399999:short line",
          "400000:short line",
          "",
          "[showing lines 399999-400000; continue with offset=400001]",
        ]);
        expect([binary, cutBinary]).toStrictEqual([
          "after.log cannot be read as text: it is binary, or it is not readable.",
          "cut.log cannot be read as text: it is binary, or it is not readable.",
        ]);
        expect(wide?.text.split("\n").slice(1)).toStrictEqual([
          "399999:x\u20AC\u{1F600}\u00E9",
          "400000:x\u20AC\u{1F600}\u00E9",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses edit, MV onto it and a session's write as too large, and leaves the file as it was",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const text = "short line\n".repeat(400_000);
        yield* writeText(`${dir}/big.log`, text);
        yield* writeText(`${dir}/small.txt`, "a\n");
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const { tag } = yield* read({ path: "big.log", limit: 1, cwd: dir, session: "s1" });
            const small = yield* read({ path: "small.txt", cwd: dir, session: "s1" });
            return yield* Effect.all([
              failureOf(
                edit({ input: `[big.log#${tag}]\nPUT 1.=1:\n+x\n`, cwd: dir, session: "s1" }),
              ),
              failureOf(edit({ input: `[big.log#${tag}]\nPUT 1.=1:\n+x\n`, cwd: dir })),
              failureOf(edit({ input: `[big.log#${tag}]\nREM\n`, cwd: dir, session: "s1" })),
              failureOf(
                edit({ input: `[small.txt#${small.tag}]\nMV big.log\n`, cwd: dir, session: "s1" }),
              ),
              failureOf(write({ path: "big.log", content: "x\n", cwd: dir, session: "s1" })),
            ]);
          }),
        );
        expect(result).toStrictEqual([
          "big.log is larger than 4 MiB, too large to edit.",
          "big.log is larger than 4 MiB, too large to edit.",
          "big.log is larger than 4 MiB, too large to edit.",
          "big.log is larger than 4 MiB, too large for `MV` to replace.",
          "big.log is larger than 4 MiB, too large for `write` to replace.",
        ]);
        expect(yield* readText(`${dir}/big.log`)).toBe(text);
        expect(yield* readText(`${dir}/small.txt`)).toBe("a\n");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads a file over 64 MiB, which pi-natives does not tag, with a tag that changes with the file, and refuses to edit it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const text = "short line\n".repeat(6_200_000);
        yield* writeText(`${dir}/huge.log`, text);
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const first = yield* read({ path: "huge.log", limit: 2, cwd: dir, session: "s1" });
            const refused = yield* failureOf(
              edit({ input: `[huge.log#${first.tag}]\nPUT 1.=1:\n+x\n`, cwd: dir, session: "s1" }),
            );
            yield* writeText(`${dir}/huge.log`, `${text}one more\n`);
            const second = yield* read({ path: "huge.log", limit: 2, cwd: dir, session: "s1" });
            return { first, refused, second };
          }),
        );
        const { first, refused, second } = result;
        const [header, ...rest] = first.text.split("\n");
        expect(tagged.exec(header ?? "")?.groups?.["tag"]).toBe(first.tag);
        expect(rest).toStrictEqual([
          "1:short line",
          "2:short line",
          "",
          "[showing lines 1-2; continue with offset=3]",
        ]);
        expect(refused).toBe("huge.log is larger than 4 MiB, too large to edit.");
        expect(second.tag).not.toBe(first.tag);
        expect(yield* readText(`${dir}/huge.log`)).toBe(`${text}one more\n`);
      }).pipe(Effect.scoped),
  );
});
