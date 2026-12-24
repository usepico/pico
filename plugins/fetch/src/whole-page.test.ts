import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  html,
  kept,
  S1,
  shownText,
  site,
  tempDir,
  textOf,
  wholePageIn,
  withFetch,
} from "../test/fetch.ts";

const sentence = "The paragraph has commas, and enough words, to count as content of the page. ";
const filler = `<p>${sentence.repeat(8)}</p>`;
const note = expect.stringContaining("[main content only, about");

const post = (name: string, text: string) => `<article><h2>${name}</h2><p>${text}</p></article>`;
const threadOf = (reply: string) =>
  `<main><h1>Forum thread</h1>${post("Alice", "How can I preserve the battery during winter?")}${post("Bob", reply)}</main>`;
const forum = threadOf("Keep it indoors and charge it monthly.");

const pageOf = (body: string) =>
  `<html><head><title>Page</title></head><body>${body}</body></html>`;
const article = `<article><h2>Install</h2>${filler}${filler}</article>`;
// Outside of what Readability takes for the main content.
const comment = (text: string) => `<div class="comment">${text}</div>`;
const lost = "Someone wrote back that this step does not hold in winter, when nothing charges.";

// Which of these pages, by its name, read shows with the note.
const notedOf = (pages: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const names = Object.keys(pages);
    const { at } = yield* site(
      Object.fromEntries(
        Object.entries(pages).map(([name, source]) => [`/${encodeURI(name)}`, html(source)]),
      ),
    );
    const { result } = yield* withFetch(
      yield* tempDir,
      Effect.filter(
        names,
        (name) =>
          Effect.map(textOf(`${at}/${encodeURI(name)}`), (text) => wholePageIn(text) !== "none"),
        { concurrency: 4 },
      ),
    );
    return result;
  }).pipe(Effect.scoped);

describe("read of a page whose main content leaves out text", { timeout: 30_000 }, () => {
  it.effect(
    "says so above the title and names a file with the whole page as markdown, and raw=true says nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { at, requests } = yield* site({ "/forum": html(forum) });
        const { result } = yield* withFetch(
          dir,
          Effect.gen(function* () {
            const main = yield* textOf(`${at}/forum`);
            const whole = yield* textOf(wholePageIn(main));
            const files = yield* kept(dir);
            return { main, whole, files, raw: yield* shownText(`${at}/forum`, { raw: true }) };
          }),
        );
        const { main, whole, files, raw } = result;
        const path = wholePageIn(main);
        expect(main).toMatch(/^\[http.*\]\n1:\[main content only, about 6\d% of/u);
        expect(main).toContain("How can I preserve the battery during winter?");
        expect(main).not.toContain("Keep it indoors");
        expect(whole).toContain("How can I preserve the battery during winter?");
        expect(whole).toContain("Keep it indoors and charge it monthly.");
        expect(whole).not.toContain("<");
        expect(files.map((name) => `${dir}/data/fetch/${name}`)).toStrictEqual([
          path.replace(".whole.md", ".md"),
          path,
        ]);
        expect(files[0]).toMatch(new RegExp(`^${S1}/`, "u"));
        expect(raw).toBe(forum);
        expect(requests).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("says so on the first page of a long one, and the next page follows it", () =>
    Effect.gen(function* () {
      const items = Array.from({ length: 3000 }, (_, at) => `<li>item ${at + 1}</li>`).join("");
      const { at, requests } = yield* site({
        "/long": html(
          pageOf(`<article>${filler}<ul>${items}</ul></article>${comment(lost).repeat(40)}`),
        ),
      });
      const { result } = yield* withFetch(
        yield* tempDir,
        Effect.gen(function* () {
          const first = yield* textOf(`${at}/long`);
          const offset = Number(/continue with offset=(\d+)\]/u.exec(first)?.[1]);
          return { first, second: yield* textOf(`${at}/long`, { offset }) };
        }),
      );
      expect(result.first.split("\n").slice(1, 4)).toStrictEqual([note, "2:", "3:# Page"]);
      const numbers = `${result.first}\n${result.second}`.matchAll(/item (\d+)$/gmu);
      expect([...numbers].map(([, n]) => Number(n))).toStrictEqual(
        Array.from({ length: 3000 }, (_, each) => each + 1),
      );
      expect(result.second).not.toContain("[main content only");
      expect(requests).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says so of comments, replies, and an article's own header and asides, however their text is marked up",
    () =>
      Effect.gen(function* () {
        const pages = {
          "a comment": pageOf(`${article}${comment(lost)}`),
          "a comment in words the article has": pageOf(
            `${article}${comment("The page has a paragraph, and enough words to count as content of the page.")}`,
          ),
          "a comment that is a link": pageOf(`${article}${comment(`<a href="/next">${lost}</a>`)}`),
          "short comments": pageOf(
            `${article}${["I also planted early.", "The shade helped.", "We used old straw.", "Mine all froze."].map(comment).join("")}`,
          ),
          "a short reply in quotation marks": threadOf("“Keep it in.”"),
          "a lead in the article's header": pageOf(
            `<article><header class="comment"><p>${lost}</p></header>${filler}${filler}</article>`,
          ),
          "a warning in the article's aside": pageOf(
            `<article>${filler}<aside><p>Make a copy first, since this step deletes it all</p></aside>${filler}</article>`,
          ),
          "a reply in parts": threadOf(
            "<span>Keep it indoors</span> <b>and charge it</b> <a href='/how'>as told here</a> <x-time>once a month</x-time>",
          ),
          "a reply that is a link": threadOf('<a href="/how">Charge it monthly.</a>'),
          "a Chinese reply": threadOf("把它放在室内并且每个月充一次电"),
          "a short Japanese reply": threadOf("毎月充電。"),
          "a short thread beside a script": pageOf(
            `<script>${"run();".repeat(500)}</script>${forum}`,
          ),
        };
        expect(yield* notedOf(pages)).toStrictEqual(Object.keys(pages));
      }),
  );

  it.effect(
    "says nothing when only headlines, labels, controls, hidden text or what surrounds the content is left out, or a sentence of a long page",
    () =>
      Effect.gen(function* () {
        const plain = {
          "an article": article,
          "an article in lines": `<div>${`${sentence.repeat(3)}<br><br>`.repeat(6)}</div>`,
          navigation: `<nav>${lost}</nav>${article}<aside>${lost}</aside>`,
          "a page's header and footer": `<header><p>${lost}</p></header>${article}<footer><p>${lost}</p></footer>`,
          roles: `<div role="banner">${lost}</div><div role="navigation">${lost}</div>${article}<div role="contentinfo">${lost}</div>`,
          headlines: `${article}${comment('<a href="/next"><h3>What the council said about the new bus route</h3></a>').repeat(20)}`,
          labels: `${article}${comment("<div>12 March 2024</div><div>Share this</div>").repeat(20)}`,
          controls: `${article}${comment(`<button>${lost}</button>`)}`,
          "hidden text": `${article}${comment(`<p hidden>${lost}</p><p style="display: none">${lost}</p><p aria-hidden="true">${lost}</p>`)}`,
          "a sentence of a long page": `<article>${filler.repeat(6)}</article>${comment(lost)}`,
        };
        expect(
          yield* notedOf(
            Object.fromEntries(Object.entries(plain).map(([name, body]) => [name, pageOf(body)])),
          ),
        ).toStrictEqual([]);
      }),
  );
});
