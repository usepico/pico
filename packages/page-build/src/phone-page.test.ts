import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { services, setup } from "../test/release.ts";
import { phoneFile, phonePage } from "./phone-page.ts";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

describe("the phone's files of a page", () => {
  it.effect(
    "are listed with their sha256 and size, and each answers with exactly the bytes listed",
    () =>
      Effect.gen(function* () {
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        const page = yield* phonePage(home, id);
        expect(page?.id).toBe(id);
        expect(page?.files.map(({ path }) => path)).toContain("index.html");
        for (const file of page?.files ?? []) {
          const answer = yield* phoneFile(home, id, file.path);
          if (answer._tag !== "File") return yield* Effect.die(`${file.path}: ${answer._tag}`);
          expect([sha256(answer.bytes), answer.bytes.length]).toStrictEqual([
            file.sha256,
            file.size,
          ]);
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "are refused with a type when the path climbs out of the page, is absolute or is not listed, and nothing outside the page is read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        yield* fs.writeFileString(`${home}/page/secret.txt`, "private");
        yield* fs.writeFileString(`${home}/page/${id}/phone/../../secret.txt`, "private");
        for (const path of [
          "../../secret.txt",
          "../page.json",
          `${home}/page/secret.txt`,
          "/etc/hosts",
          "desktop/index.html",
          "nope.js",
          "",
        ])
          expect(yield* phoneFile(home, id, path)).toStrictEqual({ _tag: "NoSuchFile" });
        for (const other of ["../..", "cccccccccccc", "../page/" + id, "", id.toUpperCase()])
          expect(yield* phoneFile(home, other, "index.html")).toStrictEqual({ _tag: "NoSuchPage" });
        expect(yield* phonePage(home, "cccccccccccc")).toBeUndefined();
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "answer that the page is gone when its directory was removed after its list was read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        yield* fs.remove(`${home}/page/${id}/phone`, { recursive: true });
        expect(yield* phoneFile(home, id, "index.html")).toStrictEqual({ _tag: "NoSuchPage" });
      }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
