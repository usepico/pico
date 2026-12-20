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
  emoji: `${"🐀".repeat(100)} kestrels ${"🏿".repeat(100)}`,
  cyrillic: "и й",
  decomposed: "jalapen\u0303os",
  apart: `sanderling first. ${filler} turnstone next. ${filler} sanderling and turnstone together.`,
  longWord: `zebra${"q".repeat(250)} and more`,
  devanagari: `${filler} किसान`,
  greek: `${filler} ΚΌΣΜΟΣ`,
  many: `${"plover ".repeat(3000)}a dunlin ${"plover ".repeat(20)}`,
  edges: `${"，".repeat(59)}乙${"，".repeat(40)}乙${"，".repeat(117)}鹭，乙${"，".repeat(79)}`,
  last: `${"x ".repeat(50)}osprey ${"y ".repeat(74)}heron`,
  crossing: `a ${"b ".repeat(24)}egret ${"c ".repeat(60)}${"z".repeat(130)} egret ${"d ".repeat(60)}`,
  crossed: `a ${"b ".repeat(24)}wren ${"c ".repeat(60)}${"k".repeat(130)} ${"d ".repeat(30)}kkkk wren ${"e ".repeat(60)}`,
  tail: `egret ${"b ".repeat(69)}c ${"w".repeat(30)} end`,
  joined: "tools call, then tool call",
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
    "is a short text whole with each run of whitespace as one space, or 160 characters of the window with the most different words of the query, cut on whole words and marked …, and marks the words found as unicode61 matches them",
    () =>
      withHistory(
        withTexts(
          Effect.gen(function* () {
            expect(yield* snippetFor("osprey nest")).toEqual({
              snippet: "where does the osprey nest?",
              matches: [
                [15, 21],
                [22, 26],
              ],
              marked: ["osprey", "nest"],
            });
            const { snippet, marked } = yield* snippetFor("herons");
            expect(snippet.startsWith("…w")).toBe(true);
            expect(snippet.endsWith("…")).toBe(true);
            expect(snippet.length).toBeLessThanOrEqual(162);
            expect(marked).toEqual(["herons"]);
            for (const word of snippet.slice(1, -1).split(" "))
              expect(texts.long.split(" ")).toContain(word);
            const zebra = yield* snippetFor("zebra");
            expect({ snippet: zebra.snippet, matches: zebra.matches }).toEqual({
              snippet: `zebra${"q".repeat(155)}…`,
              matches: [[0, 160]],
            });
            const kestrels = yield* snippetFor("kestrels");
            expect([kestrels.snippet, kestrels.marked]).toEqual([
              `…${"🐀".repeat(19)} kestrels ${"🏿".repeat(55)}…`,
              ["kestrels"],
            ]);
            const plovers = yield* snippetFor("plover dunlin");
            expect(new Set(plovers.marked)).toEqual(new Set(["plover", "dunlin"]));
            for (const [query, words] of [
              ["egret colony", ["egret", "colony"]],
              ["sanderling turnstone", ["sanderling", "turnstone"]],
              ["compaction 上下", ["Compactions", "上下", "compaction"]],
              ["naive Cafe", ["NAÏVE", "café"]],
              ["й", ["й"]],
              ["jalapenos", ["jalapen\u0303os"]],
              ["सान", ["सान"]],
              ["κόσμος", ["ΚΌΣΜΟΣ"]],
              ["鹭 乙", ["乙", "鹭"]],
              ["tool-call", ["tool call"]],
            ] as const)
              expect([query, (yield* snippetFor(query)).marked]).toEqual([query, words]);
            for (const [query, snippet] of [
              ["鹭 乙", `…${"，".repeat(40)}乙${"，".repeat(117)}鹭，…`],
              ["osprey heron", `…osprey ${"y ".repeat(74)}heron`],
              ["zzz egret", `…${"b ".repeat(19)}egret ${"c ".repeat(56)}c…`],
              ["kkk wren", `…${"d ".repeat(19)}kkkk wren ${"e ".repeat(54)}e…`],
              ["egret www", `egret ${"b ".repeat(69)}c…`],
            ] as const)
              expect([query, (yield* snippetFor(query)).snippet]).toEqual([query, snippet]);
          }),
        ),
      ),
  );
});
