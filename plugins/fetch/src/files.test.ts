import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { FilesToolsApi, ReaderAnswer, ReaderInput } from "@usepico/files-tools/api";
import { drawn, plain } from "@usepico/images/testing";
import type { Mounted } from "@usepico/kernel/testing";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import {
  bytes,
  create,
  failureOf,
  html,
  kept,
  read,
  redirect,
  S1,
  shownText,
  site,
  tempDir,
  textOf,
  typed,
  withFetch,
  writeText,
} from "../test/fetch.ts";

const PdfApi = Plugin.api("acme/pdf", {
  actions: {
    read: Action.define({ description: "Read a PDF.", input: ReaderInput, output: ReaderAnswer }),
  },
});

// Reads each file whose name ends with .pdf as the text in `copy`.
const pdfReader = (copy: string): Mounted => [
  "acme-pdf",
  Plugin.define(PdfApi, {
    setup: () =>
      Effect.as(
        Hooks.on(
          FilesToolsApi.hooks.readers,
          (readers) =>
            Effect.succeed([...readers, { reads: "PDF files", read: PdfApi.actions.read.name }]),
          { stage: "extend" },
        ),
        {
          read: {
            run: ({ path }) =>
              Effect.succeed(path.startsWith("/") && path.endsWith(".pdf") ? { path: copy } : null),
          },
        },
      ),
  }),
];

const pdf = bytes("%PDF-1.7", 0, 0xff);

describe("read of a URL that is no web page", { timeout: 30_000 }, () => {
  it.effect(
    "shows text as it is, and JSON indented without a change to its numbers, keys and strings, or as sent when raw is true",
    () =>
      Effect.gen(function* () {
        const json = '{"big":12345678901234567890,"a":[],"b":{"c":[1,"x: {\\"y, [z]"]},"a":1.0}';
        const { at } = yield* site({
          "/a.txt": typed("text/plain", "<b>one</b>\ntwo"),
          "/a.md": typed("text/markdown", "# Title\n\n*text*"),
          "/a.xml": typed("application/rss+xml", "<rss/>"),
          "/a.json": typed("application/json", json),
          "/ld": typed("application/ld+json; charset=utf-8", '{"@id":1}'),
          "/bad.json": typed("application/json", '{"a":'),
        });
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.gen(function* () {
            const shown = yield* Effect.forEach(
              ["a.txt", "a.md", "a.xml", "a.json", "ld", "bad.json"],
              (path) => shownText(`${at}/${path}`),
              { concurrency: "unbounded" },
            );
            return [...shown, yield* shownText(`${at}/a.json`, { raw: true })];
          }),
        );
        expect(result).toStrictEqual([
          "<b>one</b>\ntwo",
          "# Title\n\n*text*",
          "<rss/>",
          `{
  "big": 12345678901234567890,
  "a": [],
  "b": {
    "c": [
      1,
      "x: {\\"y, [z]"
    ]
  },
  "a": 1.0
}`,
          '{\n  "@id": 1\n}',
          '{"a":',
          json,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("pages JSON however deep its lines are nested", () =>
    Effect.gen(function* () {
      const numbers = Array.from({ length: 20_000 }, (_, each) => each + 1);
      const { at } = yield* site({
        "/deep.json": typed(
          "application/json",
          `${"[".repeat(20)}${numbers.join(",")}${"]".repeat(20)}`,
        ),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const first = yield* textOf(`${at}/deep.json`);
          return { first, last: yield* shownText(`${at}/deep.json`, { offset: 20_020 }) };
        }),
      );
      expect(result.first).toMatch(/continue with offset=\d+\]/u);
      expect(result.last.split("\n").slice(0, 2)).toStrictEqual([
        `${" ".repeat(40)}20000`,
        `${" ".repeat(38)}]`,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "hands an image and a PDF to their readers, and fails naming the URL when no reader takes it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/copy.txt`, "text of the PDF");
        const png = yield* drawn(plain(8, 6));
        const { at } = yield* site({
          "/shot.png": typed("image/png", new Uint8Array(png)),
          "/r.pdf": typed("application/pdf", pdf),
          "/2401.1": typed("application/pdf; qs=0.1", pdf),
          "/s3/r.pdf": typed("binary/octet-stream", pdf),
          "/to": redirect("/s3/r.pdf"),
        });
        const urls = ["r.pdf", "2401.1", "s3/r.pdf", "to"].map((path) => `${at}/${path}`);
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            yield* create(S1);
            const image = yield* read({ path: `${at}/shot.png`, session: S1 });
            return { image, texts: yield* Effect.forEach(urls, (url) => textOf(url)) };
          }),
          { more: [pdfReader(`${dir}/copy.txt`)] },
        );
        const { result: failure } = yield* withFetch(
          yield* tempDir,
          failureOf(textOf(`${at}/r.pdf`)),
        );
        expect(result.image).toStrictEqual({
          path: `${at}/shot.png`,
          text: "PNG image, 8x6",
          images: [expect.objectContaining({ width: 8, height: 6 })],
        });
        expect(result.texts).toStrictEqual(urls.map((url) => `[${url}]\n1:text of the PDF`));
        expect(failure).toBe(
          `${at}/r.pdf cannot be read as text: it is binary, or it is not readable.`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hands on a binary file served as text/plain as it was sent, and still decodes text",
    () =>
      Effect.gen(function* () {
        const png = yield* drawn(plain(8, 6));
        const { at } = yield* site({
          "/shot.png": typed("text/plain", new Uint8Array(png)),
          "/utf-16": typed("text/plain; charset=utf-16le", bytes(0xe5, 0x65, 0x61, 0)),
          "/colors": typed("text/plain", bytes(0x1b, "[1mbold", 0xff)),
        });
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.gen(function* () {
            yield* create(S1);
            const image = yield* read({ path: `${at}/shot.png`, session: S1 });
            return [image.text, yield* shownText(`${at}/utf-16`), yield* shownText(`${at}/colors`)];
          }),
        );
        expect(result).toStrictEqual(["PNG image, 8x6", "日a", "\u001b[1mbold\ufffd"]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows nothing for an answer that has no content", () =>
    Effect.gen(function* () {
      const { at } = yield* site({
        "/204": () => new Response(null, { status: 204 }),
        "/205": () => new Response(null, { status: 205 }),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.all([textOf(`${at}/204`), textOf(`${at}/205`)]),
      );
      expect(result).toStrictEqual([`[${at}/204]\n1:`, `[${at}/205]\n1:`]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps each file under the ending its type means, or else the one its URL has, and nothing else of the URL",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const long = `/${"l".repeat(400)}.${"x".repeat(300)}`;
        const { at } = yield* site({
          "/page.php": html("<html><body><p>one</p></body></html>"),
          "/raw.ipynb": typed("text/plain", "{}"),
          "/data.bin": typed("application/octet-stream", "one"),
          "/none": typed("", "one"),
          "/%2e%2e%2fup%00.t%2fs": typed("x/y", "one"),
          [long]: typed("x/y", "one"),
          "/photo.jpeg": typed("application/json", "1"),
        });
        const endings = yield* withFetch(
          dir,
          Effect.gen(function* () {
            const seen: Array<string> = [];
            for (const [path, raw] of [
              ["/page.php", false],
              ["/page.php", true],
              ["/raw.ipynb", false],
              ["/data.bin", false],
              ["/none", false],
              ["/%2e%2e%2fup%00.t%2fs", false],
              [long, false],
              ["/photo.jpeg", false],
            ] as const) {
              const before = new Set(yield* kept(dir));
              yield* textOf(`${at}${path}`, { raw });
              const added = (yield* kept(dir)).filter((name) => !before.has(name));
              seen.push(...added.map((name) => name.replace(/^[0-9A-Z]{26}\/[0-9A-Z]{26}/u, "")));
            }
            return seen;
          }),
        );
        expect(endings.result).toStrictEqual([
          ".md",
          ".html",
          ".ipynb",
          ".bin",
          "",
          "",
          "",
          ".json",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves every other path, a local .html file among them, to pico/files-tools", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const cwd = `${dir}/w`;
      const page = "<html><body><p>one</p></body></html>";
      yield* writeText(`${cwd}/page.html`, page);
      yield* writeText(`${cwd}/http:/x`, "local\n");
      const { result } = yield* withFetch(
        dir,
        Effect.gen(function* () {
          return {
            page: yield* textOf("page.html", { cwd }),
            local: yield* textOf("http://x", { cwd }),
            missing: yield* Effect.forEach(["ftp://x", "http:/y", "notes.md"], (path) =>
              failureOf(textOf(path, { cwd })),
            ),
          };
        }),
      );
      expect(result.page).toMatch(/^\[page\.html#[0-9A-F]{4}\]\n1:<html><body><p>one<\/p>/u);
      expect(result.local).toMatch(/^\[http:\/x#[0-9A-F]{4}\]\n1:local$/u);
      expect(result.missing).toStrictEqual(
        ["ftp://x", "http:/y", "notes.md"].map((path) =>
          expect.stringMatching(new RegExp(`^${path} does not exist\\.`, "u")),
        ),
      );
      expect(yield* kept(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
