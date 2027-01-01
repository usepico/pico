import { Seq } from "@usepico/transcript/api";
import { isMarker, isNotice, markerKind, type Read } from "./hidden.ts";

export interface Version {
  readonly input: Seq;
  readonly end: Seq;
}

const isMessage = ({ kind, data }: Read) => kind === "input" && !isNotice(data);

interface Tree {
  // Each message of the user and the message before it on its own line, null for the first.
  readonly parents: ReadonlyMap<Seq, Seq | null>;
  // Each message and the newest entry that is no rewind among the entries below it.
  readonly ends: ReadonlyMap<Seq, Seq>;
}

const treeOf = (entries: ReadonlyArray<Read>): Tree => {
  const parents = new Map<Seq, Seq | null>();
  // The newest entry that is no rewind that each message stood under directly.
  const ends = new Map<Seq, Seq>();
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
  const stand = (entry: Seq, at: Seq | null) => {
    if (at !== null) ends.set(at, Math.max(ends.get(at) ?? 0, entry) as Seq);
  };
  for (const [index, entry] of entries.entries()) {
    if (isMessage(entry)) {
      parents.set(entry.seq, tip);
      ends.set(entry.seq, entry.seq);
      tip = entry.seq;
      tips.push({ seq: entry.seq, tip });
    } else if (entry.kind === markerKind && isMarker(entry.data)) {
      const before = entries[index - 1];
      if (before !== undefined && before.kind !== markerKind) stand(before.seq, tip);
      tip = tipAfter(entry.data.after);
      tips.push({ seq: entry.seq, tip });
    }
  }
  const newest = entries.at(-1);
  if (newest !== undefined && newest.kind !== markerKind) stand(newest.seq, tip);
  // A message has a larger seq than its parent, so one pass from the newest folds every end upward.
  for (const message of [...parents.keys()].reverse()) {
    const parent = parents.get(message);
    if (parent !== null && parent !== undefined) stand(ends.get(message) ?? message, parent);
  }
  return { parents, ends };
};

export const versionsOf = (entries: ReadonlyArray<Read>, input: Seq): ReadonlyArray<Version> => {
  const { parents, ends } = treeOf(entries);
  const parent = parents.get(input);
  if (parent === undefined) return [];
  return [...parents].flatMap(([seq, each]) =>
    each === parent ? [{ input: seq, end: ends.get(seq) ?? seq }] : [],
  );
};
