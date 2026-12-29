// The text of s as plain lowercase letters, and for each of its characters the index in s that it came from, so
// that a match in the plain text marks the right characters of s.
const plain = (s: string) => {
  let text = "";
  const from: Array<number> = [];
  let at = 0;
  for (const char of s) {
    const folded = char.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
    for (const _ of folded) from.push(at);
    text += folded;
    at += char.length;
  }
  from.push(at);
  return { text, from };
};

const isWordStart = (text: string, at: number) =>
  at === 0 || /[^\p{L}\p{N}]/u.test(text[at - 1] ?? "");

const wordsOf = (query: string) =>
  plain(query)
    .text.split(/\s+/u)
    .filter((word) => word !== "");

// Where word occurs in text: its first occurrence at the start of a word, else its first occurrence.
const find = (text: string, word: string) => {
  let first = -1;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    if (isWordStart(text, at)) return { at, start: true };
    if (first === -1) first = at;
  }
  return first === -1 ? undefined : { at: first, start: false };
};

export type Mark = readonly [start: number, end: number];

export const merged = (marks: ReadonlyArray<Mark>): ReadonlyArray<Mark> => {
  const out: Array<[number, number]> = [];
  for (const [start, end] of marks.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
};

// The items that have every word of the query in the label or the detail, ignoring case and accents, each
// with the ranges of its label that the words match. Those whose label has every word at a word start come
// first, then those whose label has every word, then the rest, each kept in the order it came in. An empty
// query keeps every item, unmarked.
export const matchItems = <
  T extends { readonly label: string; readonly detail?: string | undefined },
>(
  query: string,
  items: ReadonlyArray<T>,
): ReadonlyArray<T & { readonly marks: ReadonlyArray<Mark> }> => {
  const words = wordsOf(query);
  const ranked = items.flatMap((item, order) => {
    const label = plain(item.label);
    const detail = plain(item.detail ?? "").text;
    const found = words.map((word) => ({ word, in: find(label.text, word) }));
    if (found.some(({ word, in: inLabel }) => inLabel === undefined && !detail.includes(word)))
      return [];
    const rank = found.every(({ in: inLabel }) => inLabel?.start === true)
      ? 0
      : found.every(({ in: inLabel }) => inLabel !== undefined)
        ? 1
        : 2;
    const marks = merged(
      found.flatMap(({ word, in: inLabel }) =>
        inLabel === undefined
          ? []
          : [
              [
                label.from[inLabel.at] ?? 0,
                label.from[inLabel.at + word.length] ?? item.label.length,
              ] as const,
            ],
      ),
    );
    return [{ item: { ...item, marks }, rank, order }];
  });
  return ranked.toSorted((a, b) => a.rank - b.rank || a.order - b.order).map(({ item }) => item);
};
