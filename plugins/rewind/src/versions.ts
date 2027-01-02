import { Seq } from "@usepico/transcript/api";
import { isMarker, isNotice, markerKind, rangesOf, type Read, visibilityOf } from "./hidden.ts";

export interface Version {
  readonly input: Seq;
  readonly end: Seq;
}

const isMessage = ({ kind, data }: Read) => kind === "input" && !isNotice(data);

// The previous message of the user on a message's own line, null for the first message.
export type Place = Seq | null;

export interface Tree {
  // The place of a message of the user, undefined for any other seq.
  readonly place: (input: Seq) => Place | undefined;
  // The messages at one place, oldest first.
  readonly versions: (place: Place) => ReadonlyArray<Version>;
  // The entry directly before a message of the user, whatever its kind.
  readonly before: (input: Seq) => Seq | undefined;
  // The last message on the conversation, null when there is none.
  readonly tip: Place;
}

export const treeOf = (entries: ReadonlyArray<Read>): Tree => {
  const parents = new Map<Seq, Seq | null>();
  const befores = new Map<Seq, Seq>();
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
      const previous = entries[index - 1];
      if (previous !== undefined) befores.set(entry.seq, previous.seq);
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
  const versions = new Map<Place, Array<Version>>();
  for (const [input, place] of parents)
    versions.set(place, [...(versions.get(place) ?? []), { input, end: ends.get(input) ?? input }]);
  return {
    place: (input) => parents.get(input),
    versions: (place) => versions.get(place) ?? [],
    before: (input) => befores.get(input),
    tip,
  };
};

// The entries of the line that ends at end, or of the conversation: the ones a request shows, without
// the rewind entries themselves.
export const lineOf = <Entry extends Read>(
  entries: ReadonlyArray<Entry>,
  end?: Seq,
): ReadonlyArray<Entry> => {
  const ranges = rangesOf(entries, end);
  return entries.filter(
    (entry) => entry.kind !== markerKind && visibilityOf(ranges, entry) !== "hidden",
  );
};
