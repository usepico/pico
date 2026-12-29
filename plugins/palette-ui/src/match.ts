// Folds per character, so that each UTF-16 unit of the plain text maps back to the span of the label character
// it came from; a combining mark belongs to the character before it.
const plain = (s: string) => {
  let text = "";
  const from: Array<number> = [];
  const to: Array<number> = [];
  let at = 0;
  let last = 0;
  for (const char of s) {
    const folded = char.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
    const end = at + char.length;
    if (folded === "") for (let unit = last; unit < to.length; unit++) to[unit] = end;
    else last = to.length;
    for (let unit = 0; unit < folded.length; unit++) {
      from.push(at);
      to.push(end);
    }
    text += folded;
    at = end;
  }
  return { text, from, to };
};

const isLow = (text: string, at: number) =>
  /[\uDC00-\uDFFF]/u.test(text[at] ?? "") && /[\uD800-\uDBFF]/u.test(text[at - 1] ?? "");

const isWordStart = (text: string, at: number) =>
  at === 0 ||
  /[^\p{L}\p{N}]/u.test(
    String.fromCodePoint(text.codePointAt(isLow(text, at - 1) ? at - 2 : at - 1) ?? 0),
  );

const wordsOf = (query: string) =>
  plain(query)
    .text.split(/\s+/u)
    .filter((word) => word !== "");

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
                label.to[inLabel.at + word.length - 1] ?? item.label.length,
              ] as const,
            ],
      ),
    );
    return [{ item: { ...item, marks }, rank, order }];
  });
  return ranked.toSorted((a, b) => a.rank - b.rank || a.order - b.order).map(({ item }) => item);
};
