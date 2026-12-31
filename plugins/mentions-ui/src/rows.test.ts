import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { writeMention } from "@usepico/mentions/api";
import { openMentions, sourceOf } from "../test/mentions.ts";

const item = (label: string, detail?: string) => ({
  type: "acme/words/word",
  id: label,
  label,
  ...(detail === undefined ? {} : { detail }),
});
const marker = (label: string) => writeMention({ label, type: "acme/words/word", id: label });

describe("the rows of the popup of pico/mentions-ui", () => {
  it.effect(
    "opens for an @ at a line start, after white space, opening punctuation, a Han, Hiragana, Katakana or Hangul character, CJK punctuation and a chip",
    () =>
      Effect.gen(function* () {
        const { popup } = yield* openMentions([]);
        const range = (text: string) => popup.open({ text, caret: text.length });
        for (const text of [
          "@",
          "a @k",
          "a\n@k",
          "(@k",
          "\u300c@k",
          "\u201c@k",
          "\u4f60\u597d@k",
          "\u3042@k",
          "\u30a2@k",
          "\ud55c@k",
          "\u4f60\u597d\uff0c@k",
          "\u770b\u8fd9\u91cc\uff1a@k",
          "\u597d\u3002@k",
          "\u597d\u2026@k",
          "\u6587\uff0e@k",
          "\u6587\u30fb@k",
          "\u597d\uff61@k",
          "\u597d\uff64@k",
          "\u597d\uff65@k",
          "\u597d\u2025@k",
          "\u300c\u597d\uff63@k",
          "\u300c\u597d\u300d@k",
          "\uff08\u597d\uff09@k",
          `${marker("harbor")}@k`,
        ])
          expect(range(text)?.query, text).toBe(text.endsWith("@k") ? "k" : "");
        expect(popup.open({ text: marker("harbor"), caret: 5 })).toBeNull();
        for (const text of ["me@example.com", "a1@k", "x)@k", "@ k", "a @k b"])
          expect(range(text), text).toBeNull();
      }),
  );

  it.effect("tells the range, the query and the character after it", () =>
    Effect.gen(function* () {
      const { popup } = yield* openMentions([]);
      expect(popup.open({ text: "ab @ke cd", caret: 6 })).toStrictEqual({
        from: 3,
        to: 6,
        query: "ke",
        next: " ",
      });
      expect(popup.open({ text: "ab @ke", caret: 6 })).toStrictEqual({
        from: 3,
        to: 6,
        query: "ke",
        next: "",
      });
    }),
  );

  it.effect(
    "lists the groups in the order of the hook, each row picking its mention, with a space after it unless white space or closing punctuation follows",
    () =>
      Effect.gen(function* () {
        const words = sourceOf("acme/a-words-ui/words", "Words", (query) =>
          Stream.make(
            [item("harbor", "a place"), item("kelp")].filter((one) => one.label.includes(query)),
          ),
        );
        const more = sourceOf("acme/b-more-ui/more", "More", () => Stream.make([item("tide")]));
        const { rowsFor } = yield* openMentions([words, more]);
        const answered = yield* rowsFor("see @");
        expect(answered?.lists.at(-1)).toStrictEqual([
          {
            id: "acme/a-words-ui/words acme/words/word?harbor",
            label: "harbor",
            detail: "a place",
            group: "Words",
            text: `${marker("harbor")} `,
          },
          {
            id: "acme/a-words-ui/words acme/words/word?kelp",
            label: "kelp",
            group: "Words",
            text: `${marker("kelp")} `,
          },
          {
            id: "acme/b-more-ui/more acme/words/word?tide",
            label: "tide",
            group: "More",
            text: `${marker("tide")} `,
          },
        ]);
        for (const [after, space] of [
          [" ", ""],
          [")", ""],
          ["\u3002", ""],
          ["\uff0e", ""],
          ["\u30fb", ""],
          ["\uff64", ""],
          [",", ""],
          ["x", " "],
          ["", " "],
        ] as const) {
          const text = `@k${after}`;
          const answered = yield* rowsFor(text, "0 millis", 2);
          expect(
            answered?.lists
              .at(-1)
              ?.filter((row) => row.label === "kelp")
              .map((row) => row.text),
            after,
          ).toStrictEqual([`${marker("kelp")}${space}`]);
        }
      }),
  );

  it.effect("gives the marks of an item to its row, and none for an item without any", () =>
    Effect.gen(function* () {
      const words = sourceOf("acme/a-words-ui/words", "Words", () =>
        Stream.make([
          {
            ...item("harbor"),
            marks: [
              [0, 3],
              [4, 5],
            ] as const,
          },
          { ...item("kelp"), marks: [] },
          item("tide"),
        ]),
      );
      const { rowsFor } = yield* openMentions([words]);
      const answered = yield* rowsFor("@");
      expect(answered?.lists.at(-1)?.map((row) => row.marks)).toStrictEqual([
        [
          [0, 3],
          [4, 5],
        ],
        undefined,
        undefined,
      ]);
    }),
  );

  it.effect(
    "treats an item whose marks leave the label, overlap or are not whole numbers as one of another shape",
    () =>
      Effect.gen(function* () {
        for (const marks of [
          [[0, 9]],
          [
            [0, 3],
            [2, 4],
          ],
          [[2, 2]],
          [[0.5, 2]],
          [[-1, 2]],
          "ab",
        ]) {
          const warnings: Array<string> = [];
          const words = sourceOf("acme/a-words-ui/words", "Words", () =>
            Stream.make([{ ...item("harbor"), marks: marks as never }]),
          );
          const { rowsFor } = yield* openMentions([words]).pipe(
            Effect.provide(warningsInto(warnings)),
          );
          const answered = yield* rowsFor("@");
          expect(
            answered?.lists.at(-1)?.map((row) => [row.label, row.text]),
            String(marks),
          ).toStrictEqual([["Words could not be searched.", undefined]]);
        }
      }),
  );
});
