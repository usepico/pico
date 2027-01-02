// @effect-diagnostics nodeBuiltinImport:off
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { writeFile } from "node:fs/promises";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { FilesUiApi } from "@usepico/files-ui/api";
import { breaksIn, openFile } from "@usepico/files-ui/testing";
import { withFilesUi } from "../../test/files-ui.ts";

const { count } = FilesUiApi.actions;

const aborter = () => new AbortController();

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const held = (bytes: Uint8Array) => ({ hash: sha256(bytes) as never, length: bytes.length });
const encode = (text: string) => new TextEncoder().encode(text);
const plain = (bytes: Uint8Array, before: number) =>
  bytes.slice(0, before).filter((b) => b === 10).length;

describe("count", () => {
  it.effect(
    "counts the line breaks before a place, and says the bytes there are the ones held",
    () =>
      withFilesUi(({ dir }) =>
        Effect.gen(function* () {
          const bytes = encode("one\ntwo\r\nthree\n\nfive");
          const path = `${dir}/c.log`;
          yield* Effect.promise(() => writeFile(path, bytes));
          const before = 9;
          expect(
            yield* Actions.call(count, { path, before, part: held(bytes.slice(before)) }),
          ).toStrictEqual({ from: 0, breaks: 2 });
          expect(yield* Actions.call(count, { path, before: 0, part: held(bytes) })).toStrictEqual({
            from: 0,
            breaks: 0,
          });
        }),
      ),
  );

  it.effect("says changed when the bytes at the place are others, shorter or gone", () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const bytes = encode("one\ntwo\nthree\n");
        const path = `${dir}/c.log`;
        yield* Effect.promise(() => writeFile(path, bytes));
        const part = held(bytes.slice(4));
        yield* Effect.promise(() => writeFile(path, encode("one\nTWO\nthree\n")));
        expect(yield* Actions.call(count, { path, before: 4, part })).toStrictEqual({
          changed: true,
        });
        yield* Effect.promise(() => writeFile(path, encode("one\n")));
        expect(yield* Actions.call(count, { path, before: 4, part })).toStrictEqual({
          changed: true,
        });
      }),
    ),
  );

  it.effect("counts only what follows an earlier place whose bytes are still there", () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const bytes = encode("a\nb\nc\nd\ne\nf\n");
        const path = `${dir}/c.log`;
        yield* Effect.promise(() => writeFile(path, bytes));
        const since = { offset: 4, ...held(bytes.slice(4, 8)) };
        expect(
          yield* Actions.call(count, { path, before: 8, part: held(bytes.slice(8)), since }),
        ).toStrictEqual({ from: 4, breaks: 2 });
        const edited = encode("a\nb\nX\nd\ne\nf\n");
        yield* Effect.promise(() => writeFile(path, edited));
        expect(
          yield* Actions.call(count, { path, before: 8, part: held(edited.slice(8)), since }),
        ).toStrictEqual({ from: 0, breaks: 4 });
        expect(
          yield* Actions.call(count, { path, before: 2, part: held(edited.slice(2)), since }),
        ).toStrictEqual({ from: 0, breaks: 1 });
      }),
    ),
  );

  it.effect("counts past the end of the bytes an earlier place held, in a gap", () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const bytes = encode("a\nb\nc\nd\ne\nf\ng\n");
        const path = `${dir}/c.log`;
        yield* Effect.promise(() => writeFile(path, bytes));
        const since = { offset: 2, ...held(bytes.slice(2, 4)) };
        expect(
          yield* Actions.call(count, { path, before: 10, part: held(bytes.slice(10)), since }),
        ).toStrictEqual({ from: 2, breaks: 4 });
      }),
    ),
  );

  it.effect.prop(
    "counts as a plain reference does, with and without an earlier place",
    [
      Schema.Uint8Array.check(Schema.isMaxLength(300)),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
    ],
    withRerunHint(([raw, a, b]) =>
      withFilesUi(({ dir }) =>
        Effect.gen(function* () {
          const bytes = raw.map((byte) => (byte % 5 === 0 ? 10 : byte));
          const path = `${dir}/p.log`;
          yield* Effect.promise(() => writeFile(path, bytes));
          const before = Math.min(a, bytes.length);
          const offset = Math.min(b, bytes.length);
          const part = held(bytes.slice(before));
          const plainAnswer = yield* Actions.call(count, { path, before, part });
          expect(plainAnswer).toStrictEqual({ from: 0, breaks: plain(bytes, before) });
          const since = { offset, ...held(bytes.slice(offset, offset + 20)) };
          const answer = yield* Actions.call(count, { path, before, part, since });
          if (!("from" in answer)) return yield* Effect.die("changed");
          const known = plain(bytes, answer.from);
          expect(known + answer.breaks).toBe(plain(bytes, before));
          return true;
        }),
      ),
    ),
    property({ runs: 40, dailyRuns: 400, size: 40 }),
  );

  it.effect("stops counting once its caller went away", () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const path = `${dir}/big.bin`;
        const size = 20 * 1024 * 1024;
        yield* Effect.promise(() => writeFile(path, new Uint8Array(size).fill(10)));
        const { handle } = yield* Effect.promise(() => openFile(path));
        const controller = aborter();
        const reads = { n: 0 };
        const read = handle.read.bind(handle);
        (handle as { read: unknown }).read = (...args: Array<unknown>) => {
          reads.n++;
          if (reads.n === 2) controller.abort();
          return (read as (...rest: Array<unknown>) => unknown)(...args);
        };
        const counted = yield* Effect.promise(() =>
          breaksIn(handle, 0, size, controller.signal).then(
            (breaks) => breaks,
            () => "aborted" as const,
          ),
        );
        yield* Effect.promise(() => handle.close());
        expect(counted).toBe("aborted");
        expect(reads.n).toBeLessThan(5);
      }),
    ),
  );
});
