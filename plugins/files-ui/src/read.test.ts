// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { writeFile } from "node:fs/promises";
import { Actions } from "@usepico/kernel-api";
import { FilesUiApi, readLimit } from "@usepico/files-ui/api";
import { withFilesUi } from "../test/files-ui.ts";

const { read } = FilesUiApi.actions;

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.orDie(Effect.flip(effect));

it.live("reads a stretch of a file as bytes, fewer at its end", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
      yield* Effect.promise(() => writeFile(`${dir}/h.bin`, bytes));
      const path = `${dir}/h.bin`;
      expect((yield* Actions.call(read, { path, length: 10 })).data).toStrictEqual(
        bytes.slice(0, 10),
      );
      expect((yield* Actions.call(read, { path, offset: 95, length: 10 })).data).toStrictEqual(
        bytes.slice(95),
      );
      expect((yield* Actions.call(read, { path, offset: 200, length: 10 })).data).toStrictEqual(
        new Uint8Array(),
      );
    }),
  ),
);

it.live(
  "rejects a length over 20 MiB as invalid input, and fails on a folder, a pipe and a relative path",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const tooLong = yield* failure(
          Actions.call(read, { path: `${dir}/h`, length: readLimit + 1 }),
        );
        expect(tooLong.reason._tag).toBe("Invalid");
        expect((yield* failure(Actions.call(read, { path: dir, length: 10 }))).message).toBe(
          `cannot read ${dir}: it is a folder`,
        );
        Bun.spawnSync(["mkfifo", `${dir}/pipe`]);
        expect(
          (yield* failure(Actions.call(read, { path: `${dir}/pipe`, length: 10 }))).message,
        ).toBe(`cannot read ${dir}/pipe: it is a pipe, a socket or a device`);
        expect((yield* failure(Actions.call(read, { path: "a/b", length: 10 }))).message).toContain(
          "it is a relative path",
        );
      }),
    ),
);

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

it.live(
  "answers the SHA-256 of the bytes it reads, and no data when known is the hash of those bytes",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
        const path = `${dir}/h.bin`;
        yield* Effect.promise(() => writeFile(path, bytes));
        const whole = yield* Actions.call(read, { path, length: 100 });
        expect(whole.hash).toBe(sha256(bytes));
        expect(whole.data).toStrictEqual(bytes);

        const same = yield* Actions.call(read, { path, length: 100, known: whole.hash });
        expect(same).toStrictEqual({ hash: sha256(bytes) });

        const part = yield* Actions.call(read, { path, length: 10, known: whole.hash });
        expect(part).toStrictEqual({ hash: sha256(bytes.slice(0, 10)), data: bytes.slice(0, 10) });
        const later = yield* Actions.call(read, { path, offset: 95, length: 10 });
        expect(later.hash).toBe(sha256(bytes.slice(95)));

        yield* Effect.promise(() =>
          writeFile(
            path,
            Uint8Array.from(bytes, (byte) => 255 - byte),
          ),
        );
        const changed = yield* Actions.call(read, { path, length: 100, known: whole.hash });
        expect(changed.hash).not.toBe(whole.hash);
        expect(changed.data?.[0]).toBe(255);

        expect(sha256(new Uint8Array())).toBe(
          "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        );
        const empty = yield* Actions.call(read, { path, offset: 200, length: 10 });
        expect(empty.hash).toBe(sha256(new Uint8Array()));
      }),
    ),
);

it.live("rejects a known that is not a lowercase hex SHA-256 as invalid input", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${dir}/h.bin`, "x"));
      const invalid = yield* failure(
        Actions.call(read, { path: `${dir}/h.bin`, length: 1, known: "ABC" as never }),
      );
      expect(invalid.reason._tag).toBe("Invalid");
    }),
  ),
);

it.live("rejects a known that is not a SHA-256 in lowercase hex as invalid input", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const path = `${dir}/h.bin`;
      yield* Effect.promise(() => writeFile(path, Uint8Array.of(1)));
      const real = sha256(Uint8Array.of(1));
      for (const known of ["", "abc123", real.toUpperCase(), real.slice(1), `${real}0`]) {
        const failed = yield* failure(
          Actions.call(read, { path, length: 1, known: known as never }),
        );
        expect(failed.reason._tag).toBe("Invalid");
      }
      expect(yield* Actions.call(read, { path, length: 1, known: real as never })).toStrictEqual({
        hash: real,
      });
    }),
  ),
);
