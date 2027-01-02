// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { writeFile } from "node:fs/promises";
import { Actions } from "@usepico/kernel-api";
import { FilesUiApi, type ReadAnswer, readLimit } from "@usepico/files-ui/api";
import { withFilesUi } from "../test/files-ui.ts";

const { read } = FilesUiApi.actions;

const dataOf = (answer: ReadAnswer) => ("data" in answer ? answer.data : undefined);

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.orDie(Effect.flip(effect));

it.live("reads a stretch of a file as bytes, fewer at its end", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
      yield* Effect.promise(() => writeFile(`${dir}/h.bin`, bytes));
      const path = `${dir}/h.bin`;
      expect(dataOf(yield* Actions.call(read, { path, length: 10 }))).toStrictEqual(
        bytes.slice(0, 10),
      );
      expect(dataOf(yield* Actions.call(read, { path, offset: 95, length: 10 }))).toStrictEqual(
        bytes.slice(95),
      );
      expect(dataOf(yield* Actions.call(read, { path, offset: 200, length: 10 }))).toStrictEqual(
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

const known = (bytes: Uint8Array) => ({ hash: sha256(bytes) as never, length: bytes.length });

it.live("answers the SHA-256 of the bytes it reads, with those bytes from where they start", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
      const path = `${dir}/h.bin`;
      yield* Effect.promise(() => writeFile(path, bytes));
      expect(yield* Actions.call(read, { path, length: 100 })).toStrictEqual({
        hash: sha256(bytes),
        from: 0,
        data: bytes,
      });
      expect(yield* Actions.call(read, { path, offset: 95, length: 10 })).toStrictEqual({
        hash: sha256(bytes.slice(95)),
        from: 95,
        data: bytes.slice(95),
      });
      expect(yield* Actions.call(read, { path, offset: 200, length: 10 })).toStrictEqual({
        hash: sha256(new Uint8Array()),
        from: 200,
        data: new Uint8Array(),
      });
      expect(sha256(new Uint8Array())).toBe(
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      );
    }),
  ),
);

it.live("answers only the hash when known names the whole part", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
      const path = `${dir}/h.bin`;
      yield* Effect.promise(() => writeFile(path, bytes));
      expect(yield* Actions.call(read, { path, length: 100, known: known(bytes) })).toStrictEqual({
        hash: sha256(bytes),
      });
      expect(
        yield* Actions.call(read, {
          path,
          offset: 10,
          length: 20,
          known: known(bytes.slice(10, 30)),
        }),
      ).toStrictEqual({ hash: sha256(bytes.slice(10, 30)) });
    }),
  ),
);

it.live(
  "answers only the bytes after known when the file grew, from where they start in the file",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const bytes = Uint8Array.from({ length: 100 }, (_, at) => at);
        const path = `${dir}/h.bin`;
        yield* Effect.promise(() => writeFile(path, bytes.slice(0, 60)));
        const held = known(bytes.slice(0, 60));
        yield* Effect.promise(() => writeFile(path, bytes));
        expect(yield* Actions.call(read, { path, length: 100, known: held })).toStrictEqual({
          hash: sha256(bytes),
          from: 60,
          data: bytes.slice(60),
        });
        expect(yield* Actions.call(read, { path, length: 80, known: held })).toStrictEqual({
          hash: sha256(bytes.slice(0, 80)),
          from: 60,
          data: bytes.slice(60, 80),
        });
        const fromTen = known(bytes.slice(10, 40));
        expect(
          yield* Actions.call(read, { path, offset: 10, length: 90, known: fromTen }),
        ).toStrictEqual({ hash: sha256(bytes.slice(10)), from: 40, data: bytes.slice(40) });
      }),
    ),
);

it.live(
  "answers all of the part when known does not name its start: a file cut, replaced or rewritten",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const path = `${dir}/h.bin`;
        const before = Uint8Array.from({ length: 100 }, (_, at) => at);
        const held = known(before);
        const full = (bytes: Uint8Array) => ({ hash: sha256(bytes), from: 0, data: bytes });
        const askedAfter = (bytes: Uint8Array) =>
          Effect.promise(() => writeFile(path, bytes)).pipe(
            Effect.andThen(Actions.call(read, { path, length: 200, known: held })),
          );
        const shorter = before.slice(0, 50);
        expect(yield* askedAfter(shorter)).toStrictEqual(full(shorter));
        const cutAndGrown = Uint8Array.from({ length: 150 }, (_, at) => at + 1);
        expect(yield* askedAfter(cutAndGrown)).toStrictEqual(full(cutAndGrown));
        const oneByte = Uint8Array.from({ length: 150 }, (_, at) => at);
        oneByte[50] = 255;
        expect(yield* askedAfter(oneByte)).toStrictEqual(full(oneByte));
        const sameLength = Uint8Array.from(before, (byte) => 255 - byte);
        expect(yield* askedAfter(sameLength)).toStrictEqual(full(sameLength));
        expect(yield* askedAfter(new Uint8Array())).toStrictEqual(full(new Uint8Array()));
        expect(
          yield* Actions.call(read, { path, length: 200, known: { hash: held.hash, length: 1 } }),
        ).toStrictEqual(full(new Uint8Array()));
      }),
    ),
);

it.live("rejects a known with a negative length as invalid input", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${dir}/h.bin`, "x"));
      const invalid = yield* failure(
        Actions.call(read, {
          path: `${dir}/h.bin`,
          length: 1,
          known: { hash: sha256(new Uint8Array()) as never, length: -1 },
        }),
      );
      expect(invalid.reason._tag).toBe("Invalid");
    }),
  ),
);

it.live("rejects a known that is not a lowercase hex SHA-256 as invalid input", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${dir}/h.bin`, "x"));
      const invalid = yield* failure(
        Actions.call(read, {
          path: `${dir}/h.bin`,
          length: 1,
          known: { hash: "ABC" as never, length: 1 },
        }),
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
      for (const hash of ["", "abc123", real.toUpperCase(), real.slice(1), `${real}0`]) {
        const failed = yield* failure(
          Actions.call(read, { path, length: 1, known: { hash: hash as never, length: 1 } }),
        );
        expect(failed.reason._tag).toBe("Invalid");
      }
      expect(
        yield* Actions.call(read, { path, length: 1, known: { hash: real as never, length: 1 } }),
      ).toStrictEqual({ hash: real });
    }),
  ),
);
