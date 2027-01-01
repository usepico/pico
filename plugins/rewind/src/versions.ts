import * as Schema from "effect/Schema";
import { Seq } from "@usepico/transcript/api";
import { markerKind } from "./hidden.ts";

interface Read {
  readonly seq: Seq;
  readonly kind: string;
  readonly data: unknown;
}

export interface Version {
  readonly input: Seq;
  readonly end: Seq;
}

const Rewind = Schema.Struct({ after: Seq });
const isRewind = Schema.is(Rewind);
const isNotice = Schema.is(Schema.Struct({ notice: Schema.Literal(true) }));

const isMessage = ({ kind, data }: Read) => kind === "input" && !isNotice(data);

interface Tree {
  // Each message of the user and the message before it on its own line, null for the first.
  readonly parents: ReadonlyMap<Seq, Seq | null>;
  // Each message and the newest entry that is no rewind among the entries below it.
  readonly ends: ReadonlyMap<Seq, Seq>;
  // The rewinds that went back to a message that was not on the line just before them.
  readonly returns: ReadonlySet<Seq>;
}

const treeOf = (entries: ReadonlyArray<Read>): Tree => {
  const parents = new Map<Seq, Seq | null>();
  const ends = new Map<Seq, Seq>();
  const returns = new Set<Seq>();
  // The message at the end of the line after each entry that moves it, by seq.
  const tips: Array<{ readonly seq: Seq; readonly tip: Seq | null }> = [];
  let tip: Seq | null = null;
  const tipAfter = (seq: Seq) => {
    let low = 0;
    let high = tips.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((tips[middle]?.seq ?? 0) <= seq) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? null : (tips[low - 1]?.tip ?? null);
  };
  const credit = (entry: Seq, below: Seq | null) => {
    for (let at = below; at !== null; at = parents.get(at) ?? null) {
      if ((ends.get(at) ?? 0) >= entry) return;
      ends.set(at, entry);
    }
  };
  const onLine = (message: Seq, from: Seq | null) => {
    for (let at = from; at !== null; at = parents.get(at) ?? null) if (at === message) return true;
    return false;
  };
  for (const [index, entry] of entries.entries()) {
    if (isMessage(entry)) {
      parents.set(entry.seq, tip);
      ends.set(entry.seq, entry.seq);
      credit(entry.seq, tip);
      tip = entry.seq;
      tips.push({ seq: entry.seq, tip });
    } else if (entry.kind === markerKind && isRewind(entry.data)) {
      const before = entries[index - 1];
      if (before !== undefined && before.kind !== markerKind) credit(before.seq, tip);
      const back = tipAfter(entry.data.after);
      if (back !== null && !onLine(back, tip)) returns.add(entry.seq);
      tip = back;
      tips.push({ seq: entry.seq, tip });
    }
  }
  const newest = entries.at(-1);
  if (newest !== undefined && newest.kind !== markerKind) credit(newest.seq, tip);
  return { parents, ends, returns };
};

export const versionsOf = (entries: ReadonlyArray<Read>, input: Seq): ReadonlyArray<Version> => {
  const { parents, ends } = treeOf(entries);
  const parent = parents.get(input);
  if (parent === undefined) return [];
  return [...parents].flatMap(([seq, each]) =>
    each === parent ? [{ input: seq, end: ends.get(seq) ?? seq }] : [],
  );
};

export const returnsOf = (entries: ReadonlyArray<Read>): ReadonlySet<Seq> =>
  treeOf(entries).returns;
