import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { Seq } from "@usepico/transcript/api";
import type { LoopEntry } from "@usepico/loop/api";
import { lineOf, markerKind, rangesOf, treeOf as outlineOf, visibilityOf } from "./api.ts";
import { requestEntries } from "./index.ts";

const Step = Schema.Struct({
  kind: Schema.Literals(["message", "message", "note", "notice", "rewind", "rewind"]),
  pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
  foreign: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
});

interface Entry {
  readonly seq: Seq;
  readonly kind: string;
  readonly data: unknown;
}

// The log as a plain tree: each entry that is no rewind has the entry the conversation was at as its
// parent, and a rewind moves the conversation to where its place was. Seqs of other sessions are skipped.
const treeOf = (steps: ReadonlyArray<typeof Step.Type>) => {
  const entries: Array<Entry> = [];
  const parent = new Map<number, number | null>();
  // Where the conversation stood after each entry of the log.
  const standing = new Map<number, number | null>();
  let leaf: number | null = null;
  let seq = 0;
  for (const { kind, pick, foreign } of steps) {
    seq += foreign + 1;
    const at = Seq.make(seq);
    if (kind === "rewind" && entries.length > 0) {
      const target = entries[pick % entries.length];
      if (target === undefined) continue;
      entries.push({ seq: at, kind: "rewind", data: { after: target.seq } });
      leaf = standing.get(target.seq) ?? null;
    } else {
      const started = entries.filter((entry) => entry.kind !== "rewind");
      const start = started[pick % Math.max(started.length, 1)]?.seq;
      entries.push({
        seq: at,
        kind:
          kind === "message" || (kind === "notice" && start !== undefined) ? "input" : "acme-note",
        data:
          kind === "notice" && start !== undefined
            ? { from: "test/ui", text: "t", notice: true, start }
            : { from: "test/ui", text: "t" },
      });
      parent.set(seq, leaf);
      leaf = seq;
    }
    standing.set(seq, leaf);
  }
  return { entries, parent, standing };
};

const pathOf = (parent: ReadonlyMap<number, number | null>, leaf: number | null) => {
  const path: Array<number> = [];
  for (let at = leaf; at !== null; at = parent.get(at) ?? null) path.unshift(at);
  return path;
};

const isNoticeEntry = ({ data }: Entry) =>
  typeof data === "object" && data !== null && "notice" in data;

const isMessage = (entry: Entry) => entry.kind === "input" && !isNoticeEntry(entry);

const startOf = ({ data }: Entry) => (data as { readonly start: number }).start;

describe("the rule of a log of entries and rewinds", () => {
  it.prop(
    "shows the entries of the line to any place and agrees with the tree on the versions of each message and the newest end of each",
    { steps: Schema.Array(Step).check(Schema.isMaxLength(40)) },
    withRerunHint(({ steps }) => {
      const { entries, parent, standing } = treeOf(steps);
      const content = entries.filter(({ kind }) => kind !== "rewind");

      const shown = (end?: Seq) => {
        const ranges = rangesOf(entries, end);
        return content
          .filter((entry) => visibilityOf(ranges, entry) !== "hidden")
          .map(({ seq }) => seq);
      };
      // A notice shows when its own entry or its start is on the line, and carries the taken-back
      // line when only its own entry is.
      const onLine = (line: ReadonlyArray<number>) =>
        content
          .filter(
            (entry) =>
              line.includes(entry.seq) || (isNoticeEntry(entry) && line.includes(startOf(entry))),
          )
          .map(({ seq }) => seq);
      const check = (end: Seq | undefined, leaf: number | null) => {
        const line = pathOf(parent, leaf);
        expect(shown(end)).toStrictEqual(onLine(line));
        const ranges = rangesOf(entries, end);
        for (const entry of content.filter(isNoticeEntry)) {
          const expected = !line.includes(entry.seq)
            ? line.includes(startOf(entry))
              ? "shown"
              : "hidden"
            : line.includes(startOf(entry))
              ? "shown"
              : "start-taken-back";
          expect(visibilityOf(ranges, entry)).toBe(expected);
        }
      };
      check(undefined, standing.get(entries.at(-1)?.seq ?? 0) ?? null);
      for (const { seq } of entries) check(seq, standing.get(seq) ?? null);
      const lineAt = (end?: Seq) => lineOf(entries, end).map(({ seq }) => seq);
      expect(lineAt()).toStrictEqual(shown());
      for (const { seq } of entries) expect(lineAt(seq)).toStrictEqual(shown(seq));
      // The line a window shows is what the request hook of pico/rewind leaves in a request, the rewind entries
      // apart, for the log as it was at every entry.
      const requested = (log: typeof entries) =>
        requestEntries(log as unknown as ReadonlyArray<LoopEntry>)
          .filter(({ kind }) => kind !== markerKind)
          .map(({ seq }) => seq);
      for (const at of entries.keys()) {
        const log = entries.slice(0, at + 1);
        expect(lineOf(log).map(({ seq }) => seq)).toStrictEqual(requested(log));
      }

      const messages = content.filter(isMessage);
      const messageParent = (seq: number) => {
        for (let at = parent.get(seq) ?? null; at !== null; at = parent.get(at) ?? null)
          if (messages.some((message) => message.seq === at)) return at;
        return null;
      };
      const below = (message: number) =>
        content.filter(({ seq }) => pathOf(parent, seq).includes(message));
      const oracle = (input: number) =>
        messages
          .filter(({ seq }) => messageParent(seq) === messageParent(input))
          .map(({ seq }) => ({ input: seq, end: Math.max(...below(seq).map((each) => each.seq)) }));
      // What the function is told it needs: every rewind and message, the entry before each rewind and
      // the newest entry.
      const needed = entries.filter(
        (entry, at) =>
          entry.kind === "rewind" ||
          isMessage(entry) ||
          entries[at + 1]?.kind === "rewind" ||
          at === entries.length - 1,
      );
      const whole = outlineOf(entries);
      const partial = outlineOf(needed);
      const versionsOf = (tree: typeof whole, input: number) => {
        const place = tree.place(Seq.make(input));
        return place === undefined ? [] : tree.versions(place);
      };
      for (const { seq } of messages) {
        expect(versionsOf(whole, seq)).toStrictEqual(oracle(seq));
        expect(versionsOf(partial, seq)).toStrictEqual(oracle(seq));
        expect(whole.place(Seq.make(seq))).toBe(messageParent(seq));
        const index = entries.findIndex((entry) => entry.seq === seq);
        expect(whole.before(Seq.make(seq))).toBe(entries[index - 1]?.seq);
      }
      const conversation = pathOf(parent, standing.get(entries.at(-1)?.seq ?? 0) ?? null);
      expect(whole.tip).toBe(
        conversation.findLast((seq) => messages.some((message) => message.seq === seq)) ?? null,
      );
    }),
    property({ runs: 1_000, dailyRuns: 20_000, size: 40 }),
  );
});
