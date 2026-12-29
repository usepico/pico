// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, chmod, mkdir, writeFile } from "node:fs/promises";
import { system } from "@usepico/files-ui/testing";
import { listed, watched, withFilesUi } from "../test/files-ui.ts";

const noSpace = Effect.acquireRelease(
  Effect.sync(() => {
    const { watch } = system;
    system.watch = (() => {
      throw Object.assign(new Error("ENOSPC: no watches left"), { code: "ENOSPC" });
    }) as typeof watch;
    return watch;
  }),
  (watch) => Effect.sync(() => void (system.watch = watch)),
);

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

it.live(
  "lists a folder again every 5 seconds while the system cannot watch it",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/d`);
          await writeFile(`${dir}/d/f`, "x");
        });
        yield* noSpace;
        const list = yield* listed(`${dir}/d`);
        yield* list.next(0, "1 second", () => true);
        yield* Effect.sleep("1 second");
        yield* Effect.promise(() => appendFile(`${dir}/d/f`, "yy"));
        yield* list.next(1, "7 seconds", ({ entries }) => entries[0]?.size === 3);
        yield* Effect.sleep("6 seconds");
        const count = list.items.length;
        yield* Effect.promise(() => writeFile(`${dir}/d/g`, ""));
        yield* list.next(count, "7 seconds", ({ entries }) => entries.length === 2);
        expect(list.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);
