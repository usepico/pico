const distance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++)
      row[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = row;
  }
  return previous[b.length] ?? 0;
};

export const closest = (names: ReadonlyArray<string>, name: string): ReadonlyArray<string> =>
  names
    .map((each) => ({ each, apart: distance(each, name) }))
    .toSorted((x, y) => x.apart - y.apart || (x.each < y.each ? -1 : x.each > y.each ? 1 : 0))
    .slice(0, 3)
    .map(({ each }) => each);
