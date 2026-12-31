import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { openMentions, sourceOf } from "../test/mentions.ts";

const items = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, at) => ({
    type: "acme/words/word",
    id: `${prefix}${at}`,
    label: `${prefix}${at}`,
  }));

const labelsOf = (
  rows: ReadonlyArray<{ readonly group?: string; readonly label: string }>,
  group: string,
) => rows.filter((row) => row.group === group).map((row) => row.label);

const words = (
  type: string,
  title: string,
  found: ReadonlyArray<ReturnType<typeof items>>,
  order?: number,
) => sourceOf(type, title, () => Stream.fromIterable(found), order);

describe("the order of the groups", () => {
  it.effect(
    "follows each group's order, then the hook's order, whichever plugin is listed first",
    () =>
      Effect.gen(function* () {
        const sources = [
          words("acme/a-ui/words", "Plain", [items("p", 1)]),
          words("acme/b-ui/words", "Third", [items("t", 1)], 3),
          words("acme/c-ui/words", "First", [items("f", 1)], 1),
          words("acme/d-ui/words", "Also plain", [items("a", 1)]),
        ];
        for (const listed of [sources, sources.toReversed()]) {
          const { rowsFor } = yield* openMentions(listed);
          const rows = (yield* rowsFor("@"))?.lists.at(-1) ?? [];
          const titles = [...new Set(rows.map((row) => row.group))];
          expect(titles.slice(0, 2)).toStrictEqual(["First", "Third"]);
          expect(new Set(titles.slice(2))).toStrictEqual(new Set(["Plain", "Also plain"]));
        }
      }),
  );
});

describe("the length of a group", () => {
  it.effect("is 5 rows while another group has rows, and all it sent when it is alone", () =>
    Effect.gen(function* () {
      const many = words("acme/a-ui/words", "Many", [items("m", 8)]);
      const one = words("acme/b-ui/words", "One", [items("o", 1)]);
      const none = words("acme/c-ui/words", "None", [[]]);
      const together = yield* openMentions([many, one]);
      const both = (yield* together.rowsFor("@"))?.lists.at(-1) ?? [];
      expect(labelsOf(both, "Many")).toStrictEqual(["m0", "m1", "m2", "m3", "m4"]);
      expect(labelsOf(both, "One")).toStrictEqual(["o0"]);
      const alone = yield* openMentions([many, none]);
      expect(labelsOf((yield* alone.rowsFor("@"))?.lists.at(-1) ?? [], "Many")).toHaveLength(8);
      const waiting = yield* openMentions([
        many,
        sourceOf("acme/d-ui/words", "Slow", () => Stream.never),
      ]);
      expect(
        labelsOf((yield* waiting.rowsFor("@", "500 millis"))?.lists.at(-1) ?? [], "Many"),
      ).toHaveLength(5);
    }),
  );

  it.effect(
    "never takes back a row it showed, when a group that comes late makes it share the list",
    () =>
      Effect.gen(function* () {
        const many = words("acme/a-ui/words", "Many", [items("m", 12)]);
        const late = sourceOf("acme/b-ui/words", "Late", () =>
          Stream.concat(
            Stream.make([]),
            Stream.concat(
              Stream.fromEffect(Effect.sleep("2 seconds").pipe(Effect.as(items("l", 2)))),
              Stream.never,
            ),
          ),
        );
        const { rowsFor } = yield* openMentions([many, late]);
        const lists = (yield* rowsFor("@", "3 seconds"))?.lists ?? [];
        const shown = lists.map((rows) => labelsOf(rows, "Many"));
        expect(shown.at(-1)).toHaveLength(12);
        shown.slice(1).forEach((labels, at) => {
          expect(labels.slice(0, shown[at]?.length)).toStrictEqual(shown[at]);
        });
        expect(labelsOf(lists.at(-1) ?? [], "Late")).toStrictEqual(["l0", "l1"]);
      }),
  );
});
