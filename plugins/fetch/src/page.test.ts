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

  it.effect("decodes the charset its header, its byte order mark or its meta tag names", () =>
    Effect.gen(function* () {
      const page = (head: string, ...text: ReadonlyArray<number>) =>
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
      });
      const paths = ["header", "meta", "both", "unknown", "text", "xml", "bom", "le", "be", "none"];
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

  it.effect("reads the text of a page that leaves out the html, head and body tags", () =>
    Effect.gen(function* () {
      const { at } = yield* site({
        "/implied": html("<!doctype html>\n<title>Short</title>\n<h2>Head</h2><p>one<p>two"),
        "/no-body": html("<html><head><title>Short</title></head><p>one</p><p>two</p></html>"),
        "/no-html": html("<body class='x'><p>one</p><p>two</p></body>"),
        "/text": html("only text"),
        "/empty": html(""),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.forEach(
          ["implied", "no-body", "no-html", "text", "empty"],
          (path) => shownText(`${at}/${path}`),
          { concurrency: "unbounded" },
        ),
      );
      expect(result).toStrictEqual([
        "# Short\n\n## Head\n\none\n\ntwo",
        "# Short\n\none\n\ntwo",
        "one\n\ntwo",
        "only text",
        "",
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
