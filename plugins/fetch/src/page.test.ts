import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  bytes,
  html,
  redirect,
  shownText,
  site,
  tempDir,
  textOf,
  typed,
  withFetch,
} from "../test/fetch.ts";

const sentence = "The paragraph has commas, and enough words, to count as content of the page. ";
const filler = `<p>${sentence.repeat(8)}</p>`;

const doc = `<!doctype html>
<html><head><title>The guide</title><style>.x { color: red }</style>
<script>var tracked = "yes";</script></head>
<body><nav><a href="/home">Home</a></nav><article>
<h2>Install</h2>${filler}
<p>See <a href="../api?x=a%20b&y">the API</a> or <a href="#top">the top</a>. <img src="i/a.png" alt="A"></p>
<pre><code>const a_b = 1;
  run(a_b);
</code></pre>
<h3>Plain</h3>${filler}
<pre>no_code   <b>element</b>
here</pre>
</article><script>track();</script></body></html>`;

describe("read of a web page", { timeout: 30_000 }, () => {
  it.effect(
    "shows its title, headings, absolute links and code blocks as markdown under the URL, without its scripts and styles, and its HTML as sent when raw is true",
    () =>
      Effect.gen(function* () {
        const { at } = yield* site({ "/docs/guide": html(doc) });
        const url = `${at}/docs/guide`;
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.all(
            [
              textOf(url),
              shownText(url),
              shownText(url, { raw: true }),
              shownText(url.replace("http", "HTTP")),
            ],
            { concurrency: "unbounded" },
          ),
        );
        const [text, page, raw, upper] = result;
        expect(text.split("\n")[0]).toBe(`[${url}]`);
        expect(page).toBe(
          [
            "# The guide",
            "",
            "## Install",
            "",
            sentence.repeat(8).trim(),
            "",
            `See [the API](${at}/api?x=a%20b&y) or [the top](#top). ![A](${at}/docs/i/a.png)`,
            "",
            "```",
            "const a_b = 1;",
            "  run(a_b);",
            "```",
            "",
            "### Plain",
            "",
            sentence.repeat(8).trim(),
            "",
            "```",
            "no_code   element",
            "here",
            "```",
          ].join("\n"),
        );
        expect(raw).toBe(doc);
        expect(upper).toBe(page);
      }).pipe(Effect.scoped),
  );

  it.effect("continues at the offset without a second request, and asks again without one", () =>
    Effect.gen(function* () {
      const items = Array.from({ length: 3000 }, (_, at) => `<li>item ${at + 1}</li>`).join("");
      const { at, requests } = yield* site({
        "/long": html(`<html><body><article>${filler}<ul>${items}</ul></article></body></html>`),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const first = yield* textOf(`${at}/long`);
          const offset = Number(/continue with offset=(\d+)\]/u.exec(first)?.[1]);
          const second = yield* textOf(`${at}/long`, { offset });
          const paged = requests.length;
          yield* textOf(`${at}/long`);
          return { first, second, paged };
        }),
      );
      const items1 = [...result.first.matchAll(/item (\d+)$/gmu)].map(([, n]) => Number(n));
      const items2 = [...result.second.matchAll(/item (\d+)$/gmu)].map(([, n]) => Number(n));
      expect([...items1, ...items2]).toStrictEqual(
        Array.from({ length: 3000 }, (_, each) => each + 1),
      );
      expect([result.paged, requests.length]).toStrictEqual([1, 2]);
    }).pipe(Effect.scoped),
  );

  it.effect("follows redirects, and resolves links against the page it ends at", () =>
    Effect.gen(function* () {
      const link = '<html><body><p><a href="next">next</a></p></body></html>';
      const { at, requests } = yield* site({
        "/old": redirect("/a/b?q=1%202&r"),
        "/a/b": redirect("c/page"),
        "/a/c/page": html(link),
        "/based": html(link.replace("<body>", '<head><base href="/other/"></head><body>')),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.all([textOf(`${at}/old`), textOf(`${at}/based`)]),
      );
      expect(result).toStrictEqual([
        `[${at}/old]\n1:[next](${at}/a/c/next)`,
        `[${at}/based]\n1:[next](${at}/other/next)`,
      ]);
      expect(requests.map(({ url }) => url.slice(at.length))).toStrictEqual([
        "/old",
        "/a/b?q=1%202&r",
        "/a/c/page",
        "/based",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "resolves a link to a part of the page against a base address that is not the page",
    () =>
      Effect.gen(function* () {
        const based = (base: string) =>
          html(
            `<html><head><base href="${base}"></head><body><p><a href="#install">Install</a></p></body></html>`,
          );
        const { at } = yield* site({ "/moved": based("/manual"), "/same": based("/same") });
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.all([shownText(`${at}/moved`), shownText(`${at}/same`)]),
        );
        expect(result).toStrictEqual([`[Install](${at}/manual#install)`, "[Install](#install)"]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows an image the page loads late, under its absolute address", () =>
    Effect.gen(function* () {
      const late = `<article>${filler}<p><img data-src="images/chart.png" alt="Chart"></p>${filler}</article>`;
      const { at } = yield* site({
        "/docs/late": html(`<html><body>${late}</body></html>`),
        "/docs/based": html(`<html><head><base href="/cdn/"></head><body>${late}</body></html>`),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.all([shownText(`${at}/docs/late`), shownText(`${at}/docs/based`)]),
      );
      expect(result).toStrictEqual([
        expect.stringContaining(`\n![Chart](${at}/docs/images/chart.png)\n`),
        expect.stringContaining(`\n![Chart](${at}/cdn/images/chart.png)\n`),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows an image inside the page by its type, without its data", () =>
    Effect.gen(function* () {
      const image = `<img src="data:image/png;base64,${"A".repeat(50_000)}" alt="Chart">`;
      const { at } = yield* site({
        "/inline": html(
          `<html><body><article>${filler}<p>${image}</p>${filler}</article></body></html>`,
        ),
      });
      const { result } = yield* withFetch(yield* tempDir, shownText(`${at}/inline`));
      expect(result.split("\n\n")).toStrictEqual([
        sentence.repeat(8).trim(),
        "![Chart](data:image/png;base64...)",
        sentence.repeat(8).trim(),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("resolves links against the page when HTML ignores its base address", () =>
    Effect.gen(function* () {
      const bases = {
        broken: "http://[broken",
        script: "javascript:void(0)",
        "script-with-a-host": "javascript://other.test/",
        data: "data:text/html,x",
      };
      const { at } = yield* site(
        Object.fromEntries(
          Object.entries(bases).map(([name, base]) => [
            `/docs/${name}`,
            html(
              `<html><head><base href="${base}"></head><body><p><a href="next">next</a> <img src="/a.png" alt="a"></p></body></html>`,
            ),
          ]),
        ),
      );
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.forEach(Object.keys(bases), (name) => shownText(`${at}/docs/${name}`), {
          concurrency: "unbounded",
        }),
      );
      expect(result).toStrictEqual(
        Object.keys(bases).map(() => `[next](${at}/docs/next) ![a](${at}/a.png)`),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("decodes the charset its header, its byte order mark or its meta tag names", () =>
    Effect.gen(function* () {
      const page = (head: string, ...text: ReadonlyArray<number | string>) =>
        bytes(`<html><head>${head}</head><body><p>`, ...text, "</p></body></html>");
      const meta = (charset: string) =>
        `<meta http-equiv="content-type" content="text/html; charset=${charset}">`;
      const japanese = [0x93, 0xfa, 0x96, 0x7b];
      const { at } = yield* site({
        "/header": typed('text/html; charset="Shift_JIS"', page("", ...japanese)),
        "/meta": typed("text/html", page(meta("shift_jis"), ...japanese)),
        "/both": typed("text/html; charset=windows-1252", page(meta("shift_jis"), 0x80, 0xe9)),
        "/unknown": typed(
          "text/html; charset=klingon",
          page('<meta charset="euc-jp">', 0xc6, 0xfc),
        ),
        "/text": typed("text/plain; charset=windows-1252", bytes(0x80, " caf", 0xe9)),
        "/xml": typed("application/rss+xml; charset=windows-1252", bytes("<a>", 0xe9, "</a>")),
        "/bom": typed("text/plain; charset=windows-1252", bytes(0xef, 0xbb, 0xbf, "日本")),
        "/le": typed("text/plain", bytes(0xff, 0xfe, 0xe5, 0x65, 0x2c, 0x67)),
        "/be": typed("text/plain", bytes(0xfe, 0xff, 0x65, 0xe5, 0x67, 0x2c)),
        "/none": typed("text/plain", bytes("日本 ", 0xff)),
        "/comment": typed("text/html", page('<!-- <meta charset="windows-1252"> -->', "日本")),
        "/description": typed(
          "text/html",
          page('<meta name="description" content="charset=windows-1252">', "日本"),
        ),
        "/second": typed(
          "text/html",
          page('<meta charset="klingon"><meta charset="windows-1252">', "caf", 0xe9),
        ),
        "/utf-16-in-ascii": typed("text/html", page('<meta charset="utf-16">', "日本")),
        "/xml-own": typed(
          "application/rss+xml",
          bytes('<?xml version="1.0" encoding="ISO-8859-1"?><a>', 0xe9, "</a>"),
        ),
      });
      const paths = [
        "header",
        "meta",
        "both",
        "unknown",
        "text",
        "xml",
        "bom",
        "le",
        "be",
        "none",
        "comment",
        "description",
        "second",
        "utf-16-in-ascii",
        "xml-own",
      ];
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const shown = yield* Effect.forEach(paths, (path) => shownText(`${at}/${path}`), {
            concurrency: "unbounded",
          });
          return [...shown, yield* shownText(`${at}/meta`, { raw: true })];
        }),
      );
      expect(result).toStrictEqual([
        "日本",
        "日本",
        "€é",
        "日",
        "€ café",
        "<a>é</a>",
        "日本",
        "日本",
        "日本",
        "日本 \ufffd",
        "日本",
        "日本",
        "café",
        "日本",
        '<?xml version="1.0" encoding="ISO-8859-1"?><a>é</a>',
        `<html><head>${meta("shift_jis")}</head><body><p>日本</p></body></html>`,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("decodes a large text whose characters cross the parts it is decoded in", () =>
    Effect.gen(function* () {
      const line = `${"日本語".repeat(300)}\n`;
      const text = `x${line.repeat(900)}`;
      const { at } = yield* site({ "/large": typed("text/plain", text) });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const last = yield* shownText(`${at}/large`, { offset: 389, limit: 1 });
          return { last, whole: yield* textOf(`${at}/large`, { limit: 1 }) };
        }),
      );
      expect(`${result.last}\n`).toBe(line);
      expect(result.whole).not.toContain("\ufffd");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads all the text of a page whose html, head and body tags are left out, open, repeated or closed early",
    () =>
      Effect.gen(function* () {
        const two = "<p>one</p><p>two</p>";
        const meta = '<meta charset="utf-8">';
        const title = "<title>Short</title>";
        const pages = {
          "no head": [`<html>${meta}<body>${two}</body></html>`, "one\n\ntwo"],
          "no head, a title": [`<html>${title}<body>${two}</body></html>`, "# Short\n\none\n\ntwo"],
          "no head, in capitals": [
            `<HTML LANG="en"><META CHARSET="utf-8"><BODY>${two}</BODY></HTML>`,
            "one\n\ntwo",
          ],
          "no body": [`<html><head>${title}</head>${two}</html>`, "# Short\n\none\n\ntwo"],
          "no html": [`<body data-x="1>0">${two}</body>`, "one\n\ntwo"],
          "none of the three": [
            `<!doctype html>\n${title}\n<h2>Head</h2><p>one<p>two`,
            "# Short\n\n## Head\n\none\n\ntwo",
          ],
          "text alone": ["only text", "only text"],
          "text in an open head": ["<html><head><p>one</p><body><p>two</p>", "one\n\ntwo"],
          "text before the body": ["<html><p>one</p><body><p>two</p></body></html>", "one\n\ntwo"],
          "text after the body": ["<html><body><p>one</p></body><p>two</p></html>", "one\n\ntwo"],
          "text after the end": [
            "<html><head></head><body><p>one</p></body></html><p>two</p>",
            "one\n\ntwo",
          ],
          "a second body": [
            "<html><head></head><body><p>one</p></body><body><p>two</p></body></html>",
            "one\n\ntwo",
          ],
          "a second page": [
            `<html><head>${title}</head><body><p>one</p></body></html><html><head><title>Other</title></head><body><p>two</p></body></html>`,
            "# Short\n\none\n\ntwo",
          ],
          nothing: ["", ""],
        } as const;
        const xhtml = `<?xml version="1.0"?>\n<html xmlns="http://www.w3.org/1999/xhtml">${title}<body>${two}</body></html>`;
        const { at } = yield* site({
          ...Object.fromEntries(
            Object.entries(pages).map(([name, [source]]) => [`/${encodeURI(name)}`, html(source)]),
          ),
          "/xhtml": typed("application/xhtml+xml", xhtml),
        });
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.forEach(
            [...Object.keys(pages), "xhtml"],
            (name) => Effect.map(shownText(`${at}/${encodeURI(name)}`), (text) => [name, text]),
            { concurrency: 4 },
          ),
        );
        expect(result).toStrictEqual([
          ...Object.entries(pages).map(([name, [, text]]) => [name, text]),
          ["xhtml", "# Short\n\none\n\ntwo"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that a page of mostly script and little text likely renders with JavaScript, and says so of no short page without scripts",
    () =>
      Effect.gen(function* () {
        const { at } = yield* site({
          "/app": html(
            `<html><head><title>App</title></head><body><div id="root">Loading</div><script>${"run();".repeat(500)}</script></body></html>`,
          ),
          "/short": html(
            `<html><head><style>${"a{}".repeat(500)}</style></head><body>ok</body></html>`,
          ),
        });
        const { result } = yield* withFetch(
          yield* tempDir,
          Effect.all([shownText(`${at}/app`), shownText(`${at}/short`)]),
        );
        expect(result).toStrictEqual([
          expect.stringMatching(
            /^\[only 7 characters of text .*JavaScript.*\]\n\n# App\n\nLoading$/u,
          ),
          "ok",
        ]);
      }).pipe(Effect.scoped),
  );
});
