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
