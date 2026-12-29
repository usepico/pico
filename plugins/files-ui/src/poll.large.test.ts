// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, chmod, mkdir, writeFile } from "node:fs/promises";
import { watched, withFilesUi } from "../test/files-ui.ts";

const size = (bytes: number) => (item: { readonly _tag: string; readonly file?: unknown }) =>
  item._tag === "Found" && (item.file as { readonly size?: number }).size === bytes;

it.live(
  "describes a file again every 5 seconds while the system cannot watch its folder",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/d`);
          await writeFile(`${dir}/d/f`, "x");
          await chmod(`${dir}/d`, 0o300);
        });
        yield* Effect.addFinalizer(() => Effect.promise(() => chmod(`${dir}/d`, 0o700)));
        const file = yield* watched(`${dir}/d/f`);
        yield* file.next(0, "1 second", size(1));
        yield* Effect.sleep("6 seconds");
        expect(file.items.length).toBe(1);
        yield* Effect.promise(() => appendFile(`${dir}/d/f`, "yy"));
        yield* file.next(1, "7 seconds", size(3));
        yield* Effect.promise(() => appendFile(`${dir}/d/f`, "z"));
        yield* file.next(2, "7 seconds", size(4));
        expect(file.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);
