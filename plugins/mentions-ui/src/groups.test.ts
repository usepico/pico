import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";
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

  it.effect("caps a group that sends more rows after another group has joined it", () =>
    Effect.gen(function* () {
      const grows = sourceOf("acme/a-ui/words", "First", () =>
        Stream.concat(
          Stream.make(items("a", 1)),
          Stream.fromEffect(Effect.sleep("1 second").pipe(Effect.as(items("a", 8)))).pipe(
            Stream.concat(Stream.never),
          ),
        ),
      );
      const joins = sourceOf("acme/b-ui/words", "Second", () =>
        Stream.concat(
          Stream.make([]),
          Stream.fromEffect(Effect.sleep("500 millis").pipe(Effect.as(items("b", 2)))).pipe(
            Stream.concat(Stream.never),
          ),
        ),
      );
      const { rowsFor } = yield* openMentions([grows, joins]);
      const lists = (yield* rowsFor("@", "2 seconds"))?.lists ?? [];
      expect(lists.map((rows) => labelsOf(rows, "First").length)).toContain(1);
      expect(labelsOf(lists.at(-1) ?? [], "First")).toStrictEqual(["a0", "a1", "a2", "a3", "a4"]);
      expect(labelsOf(lists.at(-1) ?? [], "Second")).toStrictEqual(["b0", "b1"]);
    }),
  );

  it.effect(
    "caps a group that was shorter while alone, when it sends more rows after another group has joined it",
    () =>
      Effect.gen(function* () {
        const later = (after: Duration.Input, found: ReturnType<typeof items>) =>
          Stream.fromEffect(Effect.sleep(after).pipe(Effect.as(found)));
        const shrinks = sourceOf("acme/a-ui/words", "First", () =>
          Stream.make(items("a", 8)).pipe(
            Stream.concat(later("300 millis", items("a", 1))),
            Stream.concat(later("400 millis", items("a", 8))),
            Stream.concat(Stream.never),
          ),
        );
        const joins = sourceOf("acme/b-ui/words", "Second", () =>
          Stream.make([]).pipe(
            Stream.concat(later("400 millis", items("b", 2))),
            Stream.concat(Stream.never),
          ),
        );
        const { rowsFor } = yield* openMentions([shrinks, joins]);
        const lists = (yield* rowsFor("@", "3 seconds"))?.lists ?? [];
        const counts = lists.map((rows) => labelsOf(rows, "First").length);
        expect(counts).toContain(8);
        expect(counts).toContain(1);
        expect(labelsOf(lists.at(-1) ?? [], "First")).toStrictEqual(["a0", "a1", "a2", "a3", "a4"]);
        expect(labelsOf(lists.at(-1) ?? [], "Second")).toStrictEqual(["b0", "b1"]);
      }),
  );

  it.effect("keeps the cap when every group fails and comes back one after the other", () =>
    Effect.gen(function* () {
      const flaky = (type: string, title: string, prefix: string, delay: Duration.Input) => {
        let asked = 0;
        return sourceOf(type, title, () =>
          ++asked === 1
            ? Stream.concat(
                Stream.make(items(prefix, 8)),
                Stream.fail(new UiPlugin.CommandFailed({ message: "pico is away" })),
              )
            : Stream.fromEffect(Effect.sleep(delay).pipe(Effect.as(items(prefix, 8)))).pipe(
                Stream.concat(Stream.never),
              ),
        );
      };
      const { rowsFor } = yield* openMentions([
        flaky("acme/a-ui/words", "First", "a", "0 millis"),
        flaky("acme/b-ui/words", "Second", "b", "500 millis"),
      ]);
      const lists = (yield* rowsFor("@", "3 seconds"))?.lists ?? [];
      expect(lists.some((rows) => rows.some((row) => row.label === "pico is away"))).toBe(true);
      for (const rows of lists) expect(labelsOf(rows, "First").length).toBeLessThanOrEqual(5);
      expect(labelsOf(lists.at(-1) ?? [], "First")).toHaveLength(5);
      expect(labelsOf(lists.at(-1) ?? [], "Second")).toHaveLength(5);
    }),
  );
});
