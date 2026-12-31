import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  failureOf,
  kept,
  makeFolder,
  read,
  remove,
  removeFile,
  replied,
  S1,
  S2,
  sha256,
  tempDir,
  withReplies,
  write,
} from "../test/html.ts";

const page = (heading: string) => `<!doctype html><h1>${heading}</h1>`;

describe("the HTML pages of a reply", () => {
  it.effect(
    "are copied as the reply is written, so the embed reads the page as it was after the file is overwritten or gone, until the session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* write(`${dir}/tides.html`, page("Harbor tides"));
        const said = `Before\n\n![Tides](${dir}/tides.html)\n\nAfter`;
        yield* withReplies(dir, (models) =>
          Effect.gen(function* () {
            const stored = yield* replied(models, said);
            expect(stored.content).toStrictEqual([{ type: "text", text: said }]);
            expect(stored.embeds).toStrictEqual([
              {
                path: `${dir}/tides.html`,
                type: "pico/html/page",
                data: { session: S1, hash: sha256(page("Harbor tides")), name: "tides.html" },
              },
            ]);
            const ref = stored.embeds?.[0]?.data ?? { session: S1, hash: "", name: "" };
            yield* write(`${dir}/tides.html`, page("Changed"));
            yield* removeFile(`${dir}/tides.html`);
            expect(yield* read(ref)).toStrictEqual({
              path: `${dir}/html/${S1}/${ref.hash}/tides.html`,
              text: page("Harbor tides"),
            });
            expect(yield* kept(dir)).toStrictEqual([
              S1,
              `${S1}/${ref.hash}`,
              `${S1}/${ref.hash}/tides.html`,
            ]);
            yield* remove(S1);
            expect(yield* kept(dir)).toStrictEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show for a name with a space, a relative path, ~/, capitals and .htm, and stay links for what is no page",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* makeFolder(`${dir}/cwd/sub`);
        yield* makeFolder(`${dir}/home`);
        yield* makeFolder(`${dir}/cwd/x.html`);
        yield* write(`${dir}/cwd/a b.html`, page("a"));
        yield* write(`${dir}/cwd/x2.html`, page("x"));
        yield* write(`${dir}/home/h.html`, page("h"));
        yield* write(`${dir}/cwd/PAGE.HTM`, page("p"));
        yield* write(`${dir}/cwd/sub/s#1?.htm`, page("s"));
        yield* write(`${dir}/cwd/notes.txt`, page("t"));
        yield* write(`${dir}/cwd/latin.html`, new Uint8Array([0x3c, 0x70, 0x3e, 0xe9, 0x3c]));
        yield* write(`${dir}/cwd/nul.html`, new Uint8Array([0x3c, 0x70, 0x3e, 0x00, 0x3c]));
        yield* write(`${dir}/cwd/limit.html`, "a".repeat(1024 * 1024));
        yield* write(`${dir}/cwd/over.html`, "a".repeat(1024 * 1024 + 1));
        const said = [
          "![a b](a%20b.html)",
          "![x](x2.html)",
          "![h](~/h.html)",
          "![p](PAGE.HTM)",
          "![s](sub/s%231%3F.htm)",
          "![t](notes.txt)",
          "![l](latin.html)",
          "![z](nul.html)",
          "![m](limit.html)",
          "![o](over.html)",
          "![f](x.html)",
          "![n](missing.html)",
          "![w](https://example.com/x.html)",
          "[live](x2.html)",
        ].join(" ");
        const stored = yield* withReplies(dir, (models) => replied(models, said), {
          cwd: `${dir}/cwd`,
        });
        expect(stored.embeds?.map(({ path }) => path)).toStrictEqual([
          "a%20b.html",
          "x2.html",
          "~/h.html",
          "PAGE.HTM",
          "sub/s%231%3F.htm",
          "limit.html",
        ]);
        expect(stored.embeds?.map(({ data }) => data.name)).toStrictEqual([
          "a b.html",
          "x2.html",
          "h.html",
          "PAGE.HTM",
          "s#1?.htm",
          "limit.html",
        ]);
        expect(stored.content).toStrictEqual([{ type: "text", text: said }]);
      }).pipe(Effect.scoped),
  );

  it.effect("copy a page whose file name is as long as a name can be", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const name = `${"n".repeat(250)}.html`;
      yield* write(`${dir}/${name}`, page("Long"));
      const stored = yield* withReplies(dir, (models) => replied(models, `![](${name})`));
      expect(stored.embeds?.map(({ data }) => data.name)).toStrictEqual([name]);
    }).pipe(Effect.scoped),
  );

  it.effect("keep the copies of another session when one session is deleted", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* write(`${dir}/tides.html`, page("Harbor tides"));
      yield* withReplies(dir, (models) =>
        Effect.gen(function* () {
          yield* replied(models, "![](tides.html)", S1);
          const second = yield* replied(models, "![](tides.html)", S2);
          yield* remove(S1);
          const names = yield* kept(dir);
          expect(names.every((name) => name.startsWith(S2))).toBe(true);
          expect(names.length).toBe(3);
          expect((yield* read(second.embeds?.[0]?.data ?? ({} as never))).text).toBe(
            page("Harbor tides"),
          );
        }),
      );
    }).pipe(Effect.scoped),
  );
});

describe("pico/html/read", () => {
  it.effect(
    "fails the same way for a missing copy, a damaged copy and a name outside the folder",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* write(`${dir}/tides.html`, page("Harbor tides"));
        const failures = yield* withReplies(dir, (models) =>
          Effect.gen(function* () {
            const ref = (yield* replied(models, "![](tides.html)")).embeds?.[0]?.data;
            const hash = ref?.hash ?? "";
            yield* write(`${dir}/secret.html`, page("secret"));
            const folder = `${dir}/html/${S1}/${hash}`;
            const missing = yield* failureOf(read({ session: S1, hash, name: "none.html" }));
            const outside = yield* failureOf(
              read({ session: S1, hash, name: "../../../secret.html" }),
            );
            yield* write(`${folder}/tides.html`, page("Damaged"));
            const damaged = yield* failureOf(read({ session: S1, hash, name: "tides.html" }));
            return [missing, outside, damaged];
          }),
        );
        expect(failures[0]).toBe("the page file is missing or damaged");
        expect(failures[2]).toBe("the page file is missing or damaged");
        expect(failures[1]).toContain("file name");
      }).pipe(Effect.scoped),
  );
});
