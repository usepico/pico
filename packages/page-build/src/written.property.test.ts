import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { property, tempDir, withRerunHint } from "@usepico/kernel/testing";
import { services } from "../test/release.ts";
import { shellNames, type ShellName } from "./page.ts";
import { shellFile, shellPage } from "./shell-page.ts";
import type { Shell } from "./shell.ts";
import { written } from "@usepico/page-build/written";

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

const names = ["a.js", "b.mjs", "c.wasm", "d.html", "e.bin", "f g.txt", "é.css", "h"];
const Role = Schema.Literals(["own", "bundled", "code", "none"]);
const byte = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
const Slot = Schema.Struct({
  role: Role,
  bytes: Schema.Array(byte).check(Schema.isMaxLength(6)),
});
const slots = Schema.Array(Slot).check(Schema.isMaxLength(names.length));
type Slots = typeof slots.Type;

const entries = (chosen: Slots, role: typeof Role.Type) =>
  chosen.flatMap((slot, at) =>
    slot.role === role ? [[names[at] ?? "", Uint8Array.from(slot.bytes)] as const] : [],
  );

const shellOf = (chosen: Slots): Shell => ({
  page: "",
  worker: "",
  files: Object.fromEntries(entries(chosen, "own")),
  code: Object.fromEntries(entries(chosen, "code")),
  html: async () => "<html></html>",
});

let cases = 0;

describe("the files of a page written for both shells", () => {
  it.effect.prop(
    "come back each with its listed sha256, size and bytes, and no file of the window's code is listed or answered for either shell",
    { desktop: slots, phone: slots },
    withRerunHint((chosen) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = `${yield* tempDir}/${cases++}`;
        const out = `${home}/out`;
        const bundled = (shell: ShellName) =>
          entries(chosen[shell], "bundled").map(([path, bytes]) => ({ path, bytes }));
        const id = yield* written(
          { release: "", version: "1", out, plugins: [] },
          {
            shells: { desktop: shellOf(chosen.desktop), phone: shellOf(chosen.phone) },
            bundle: {
              shells: { desktop: bundled("desktop"), phone: bundled("phone") },
              madeOf: new Map(),
            },
          },
        );
        yield* fs.makeDirectory(`${home}/page`, { recursive: true });
        yield* fs.rename(`${out}/page`, `${home}/page/${id}`);
        for (const shell of shellNames) {
          const own = new Map([
            ...entries(chosen[shell], "bundled"),
            ...entries(chosen[shell], "own"),
          ]);
          const listed = (yield* shellPage(home, id, shell))?.files ?? [];
          expect(listed.map(({ path }) => path).toSorted()).toStrictEqual(
            ["index.html", ...own.keys()].toSorted(),
          );
          for (const file of listed) {
            const answer = yield* shellFile(home, id, shell, file.path);
            if (answer._tag !== "File") return yield* Effect.die(`${file.path}: ${answer._tag}`);
            expect([sha256(answer.bytes), answer.bytes.length]).toStrictEqual([
              file.sha256,
              file.size,
            ]);
            const expected = own.get(file.path);
            if (expected !== undefined) expect([...answer.bytes]).toStrictEqual([...expected]);
          }
          for (const [path] of entries(chosen[shell], "code"))
            expect(yield* shellFile(home, id, shell, path)).toStrictEqual({ _tag: "NoSuchFile" });
        }
        return true;
      }).pipe(Effect.scoped, Effect.provide(services)),
    ),
    property({ runs: 100, dailyRuns: 2_000, size: 8 }),
  );
});
