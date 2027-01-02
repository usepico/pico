import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { shellNames } from "./page.ts";
import { services, setup } from "../test/release.ts";
import { shellFile, shellPage } from "./shell-page.ts";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

describe.each(shellNames)("the %s files of a page", (shell) => {
  it.effect(
    "are listed with their sha256 and size, and each answers with exactly the bytes listed",
    () =>
      Effect.gen(function* () {
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        const page = yield* shellPage(home, id, shell);
        expect(page?.id).toBe(id);
        expect(page?.files.map(({ path }) => path)).toContain("index.html");
        for (const file of page?.files ?? []) {
          const answer = yield* shellFile(home, id, shell, file.path);
          if (answer._tag !== "File") return yield* Effect.die(`${file.path}: ${answer._tag}`);
          expect([sha256(answer.bytes), answer.bytes.length]).toStrictEqual([
            file.sha256,
            file.size,
          ]);
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "are refused with a type when the path climbs out of the page, is absolute, is not listed or is the other shell's, and nothing outside the page is read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        yield* fs.writeFileString(`${home}/page/secret.txt`, "private");
        yield* fs.writeFileString(`${home}/page/${id}/${shell}/../../secret.txt`, "private");
        const other = shell === "desktop" ? "phone" : "desktop";
        const otherOnly = shell === "phone" ? "made.bin" : "phone-only.bin";
        const ownOnly = shell === "phone" ? "phone-only.bin" : "made.bin";
        for (const path of [
          "../../secret.txt",
          "../page.json",
          `${home}/page/secret.txt`,
          "/etc/hosts",
          `${other}/index.html`,
          otherOnly,
          "nope.js",
          "",
        ])
          expect(yield* shellFile(home, id, shell, path)).toStrictEqual({ _tag: "NoSuchFile" });
        expect(yield* shellFile(home, id, shell, ownOnly)).toMatchObject({ _tag: "File" });
        for (const unknown of ["../..", "cccccccccccc", "../page/" + id, "", id.toUpperCase()])
          expect(yield* shellFile(home, unknown, shell, "index.html")).toStrictEqual({
            _tag: "NoSuchPage",
          });
        expect(yield* shellPage(home, "cccccccccccc", shell)).toBeUndefined();
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "answer that the page is gone when its directory was removed after its list was read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const { id } = yield* build([]);
        yield* fs.remove(`${home}/page/${id}/${shell}`, { recursive: true });
        expect(yield* shellFile(home, id, shell, "index.html")).toStrictEqual({
          _tag: "NoSuchPage",
        });
      }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe("the desktop files of a page", () => {
  it.effect("leave out the files of the window's program, which stay in the page's directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { build, home } = yield* setup;
      const { id } = yield* build([]);
      expect(yield* fs.exists(`${home}/page/${id}/desktop/program.bin`)).toBe(true);
      expect((yield* shellPage(home, id, "desktop"))?.files.map(({ path }) => path)).not.toContain(
        "program.bin",
      );
      expect(yield* shellFile(home, id, "desktop", "program.bin")).toStrictEqual({
        _tag: "NoSuchFile",
      });
      expect(yield* shellFile(home, id, "phone", "program.bin")).toStrictEqual({
        _tag: "NoSuchFile",
      });
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
