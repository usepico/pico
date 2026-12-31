import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { natives } from "@usepico/files-tools/testing";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { parseDiff } from "@usepico/edit-ui/testing";

const line = Schema.Literals(["a", "b", "", " ", "}", "+x", "-3|y", "1|z", "...", "\u2028", "c\r"]);
const lines = Schema.Array(line).check(Schema.isMaxLength(30));
const chunk = Schema.Array(line).check(Schema.isMaxLength(8));
const base = Schema.Tuple([chunk, chunk, chunk, chunk]);
const at = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 30 }));
const Edit = Schema.Union([
  Schema.TaggedStruct("Insert", { at, line }),
  Schema.TaggedStruct("Remove", { at }),
  Schema.TaggedStruct("Replace", { at, line }),
]);

const Edited = Schema.TaggedStruct("Edited", {
  base,
  edits: Schema.Array(Edit).check(Schema.isMaxLength(8)),
});

const edited = (old: ReadonlyArray<string>, edits: ReadonlyArray<typeof Edit.Type>) =>
  edits.reduce((all, edit) => {
    const next = [...all];
    const place = edit.at % (next.length + (edit._tag === "Insert" ? 1 : 0) || 1);
    if (edit._tag === "Insert") next.splice(place, 0, edit.line);
    else if (next.length > 0)
      next.splice(place, 1, ...(edit._tag === "Replace" ? [edit.line] : []));
    return next;
  }, old);

const text = (all: ReadonlyArray<string>, ends: boolean) =>
  all.join("\n") + (ends && all.length > 0 ? "\n" : "");
const linesOf = (content: string) =>
  content === "" ? [] : (content.endsWith("\n") ? content.slice(0, -1) : content).split("\n");
const withoutReturn = (value: string | undefined) => value?.replace(/\r$/u, "");

describe("an edit diff", () => {
  it.prop(
    "shows rows that turn the old file into the new one",
    {
      kind: Schema.Union([
        Edited,
        Edited,
        Edited,
        Schema.TaggedStruct("Independent", { old: lines, other: lines }),
      ]),
      oldEnds: Schema.Boolean,
      newEnds: Schema.Boolean,
    },
    withRerunHint(({ kind, oldEnds, newEnds }) => {
      const [before, after] =
        kind._tag === "Edited"
          ? [kind.base.flat(), edited(kind.base.flat(), kind.edits)]
          : [kind.old, kind.other];
      const oldText = text(before, oldEnds);
      const newText = text(after, newEnds);
      const oldLines = linesOf(oldText);
      const newLines = linesOf(newText);
      const { diff } = natives().editDiffString(oldText, newText);
      const parsed = parseDiff(diff);
      expect(parsed, diff).toBeDefined();
      const removed = new Set<number>();
      const added = new Map<number, string>();
      for (const { sign, line: number, text: row } of parsed?.hunks.flat() ?? []) {
        if (sign === "+") {
          expect(row, `new line ${number} of ${JSON.stringify(diff)}`).toBe(
            withoutReturn(newLines[number - 1]),
          );
          added.set(number, row);
        } else {
          expect(row, `old line ${number} of ${JSON.stringify(diff)}`).toBe(
            withoutReturn(oldLines[number - 1]),
          );
          if (sign === "-") removed.add(number);
        }
      }
      const kept = oldLines.filter((_, index) => !removed.has(index + 1)).map(withoutReturn);
      const rebuilt: Array<string | undefined> = [];
      let next = 0;
      while (added.has(rebuilt.length + 1) || next < kept.length)
        rebuilt.push(added.get(rebuilt.length + 1) ?? kept[next++]);
      expect(rebuilt, JSON.stringify(diff)).toStrictEqual(newLines.map(withoutReturn));
    }),
    property({ runs: 1_000, dailyRuns: 50_000, size: 30 }),
  );
});
