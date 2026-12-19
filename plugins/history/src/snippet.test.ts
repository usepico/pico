import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { create, indexed, S1, search, user, withHistory, write } from "../test/history.ts";

const before = Array.from({ length: 60 }, (_, i) => `w${i}x`).join(" ");
const after = Array.from({ length: 60 }, (_, i) => `v${i}x`).join(" ");
const filler = "lorem ipsum dolor sit amet ".repeat(12);

const texts = {
  short: "  where does\n\n the   osprey\tnest?  ",
  long: `${before} a herons dives ${after}`,
  window: `egret alone here. ${filler} an egret and its colony together. ${filler}`,
  tokens: "Compactions 压缩上下文 compaction",
  accents: "A NAÏVE café",
  emoji: `${"😀".repeat(100)} kestrels ${"😀".repeat(100)}`,
  cyrillic: "и й",
  decomposed: "jalapen\u0303os",
  apart: `sanderling first. ${filler} turnstone next. ${filler} sanderling and turnstone together.`,
  longWord: `zebra${"q".repeat(250)} and more`,
  devanagari: `${filler} किसान`,
  greek: `${filler} ΚΌΣΜΟΣ`,
  many: `${"plover ".repeat(3000)}a dunlin ${"plover ".repeat(20)}`,
};

// The snippet of the one match of query, and the words its spans mark.
const snippetFor = (query: string) =>
  Effect.gen(function* () {
    const [hit] = (yield* search({ query })).hits;
    if (hit === undefined) return yield* Effect.die(`no match for ${query}`);
    return {
      snippet: hit.snippet,
      matches: hit.matches,
      marked: hit.matches.map(([start, end]) => hit.snippet.slice(start, end)),
    };
  });

const withTexts = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* create(S1);
    const seqs = yield* write(
      S1,
      Object.values(texts).map((text) => user(text)),
    );
    const last = seqs.at(-1);
    if (last === undefined) return yield* Effect.die("nothing was written");
    yield* indexed(S1, last);
    return yield* check;
  });

describe("the snippet of a match", () => {
  it.effect(
    "is a short text whole, with each run of whitespace as one space, and spans that mark the words found",
    () =>
      withHistory(
        withTexts(
          Effect.map(snippetFor("osprey nest"), (found) =>
            expect(found).toEqual({
              snippet: "where does the osprey nest?",
              matches: [
                [15, 21],
                [22, 26],
              ],
              marked: ["osprey", "nest"],
            }),
          ),
        ),
      ),
  );

  it.effect(
    "cuts a long text to 160 characters around the match, marks each cut end with …, and opens and closes on whole words",
    () =>
      withHistory(
        withTexts(
          Effect.map(snippetFor("herons"), ({ snippet, marked }) => {
            expect(snippet.startsWith("…w")).toBe(true);
            expect(snippet.endsWith("…")).toBe(true);
            expect(snippet.length).toBeLessThanOrEqual(162);
            expect(marked).toEqual(["herons"]);
            for (const word of snippet.slice(1, -1).split(" "))
              expect(texts.long.split(" ")).toContain(word);
          }),
        ),
      ),
  );

  it.effect("is the window that holds the most different words of the query", () =>
    withHistory(
      withTexts(
        Effect.gen(function* () {
          expect((yield* snippetFor("egret colony")).marked).toEqual(["egret", "colony"]);
          expect((yield* snippetFor("sanderling turnstone")).marked).toEqual([
            "sanderling",
            "turnstone",
          ]);
        }),
      ),
    ),
  );

  it.effect(
    "marks CJK words where they appear, Latin words as the whole tokens they start, whatever their case and accents",
    () =>
      withHistory(
        withTexts(
          Effect.gen(function* () {
            expect((yield* snippetFor("compaction 上下")).marked).toEqual([
              "Compactions",
              "上下",
              "compaction",
            ]);
            expect((yield* snippetFor("naive Cafe")).marked).toEqual(["NAÏVE", "café"]);
            expect((yield* snippetFor("й")).marked).toEqual(["й"]);
            expect((yield* snippetFor("jalapenos")).marked).toEqual(["jalapen\u0303os"]);
          }),
        ),
      ),
  );

  it.effect(
    "marks words where unicode61 parts and folds them: inside a Devanagari word, and with a final sigma",
    () =>
      withHistory(
        withTexts(
          Effect.gen(function* () {
            expect((yield* snippetFor("सान")).marked).toEqual(["सान"]);
            expect((yield* snippetFor("κόσμος")).marked).toEqual(["ΚΌΣΜΟΣ"]);
          }),
        ),
      ),
  );

  it.effect("finds the window with the most different words among thousands of matches", () =>
    withHistory(
      withTexts(
        Effect.map(snippetFor("plover dunlin"), ({ marked }) =>
          expect(new Set(marked)).toEqual(new Set(["plover", "dunlin"])),
        ),
      ),
    ),
  );

  it.effect("marks a word longer than the snippet as far as the snippet shows it", () =>
    withHistory(
      withTexts(
        Effect.map(snippetFor("zebra"), ({ snippet, matches }) => {
          expect(snippet).toBe(`zebra${"q".repeat(155)}…`);
          expect(matches).toEqual([[0, 160]]);
        }),
      ),
    ),
  );

  it.effect("never splits a character outside the BMP at a cut end", () =>
    withHistory(
      withTexts(
        Effect.map(snippetFor("kestrels"), ({ snippet, marked }) => {
          expect(snippet.isWellFormed()).toBe(true);
          expect(marked).toEqual(["kestrels"]);
        }),
      ),
    ),
  );
});
