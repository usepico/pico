export type Pair =
  | readonly [before: number, after: number]
  | readonly [before: number, after: undefined]
  | readonly [before: undefined, after: number];

const mostChanges = 1000;

const furthest = (trace: ReadonlyArray<Int32Array>, d: number, k: number) => trace[d]?.[k + d] ?? 0;

const fromBelow = (trace: ReadonlyArray<Int32Array>, d: number, k: number) =>
  k === -d || (k !== d && furthest(trace, d - 1, k - 1) < furthest(trace, d - 1, k + 1));

const walked = (trace: ReadonlyArray<Int32Array>, n: number, m: number): Pair[] => {
  const pairs: Pair[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const k = x - y;
    const below = fromBelow(trace, d, k);
    const fromX = furthest(trace, d - 1, below ? k + 1 : k - 1);
    const fromY = fromX - (below ? k + 1 : k - 1);
    for (const start = below ? fromX : fromX + 1; x > start;) pairs.push([--x, --y]);
    pairs.push(below ? [undefined, fromY] : [fromX, undefined]);
    x = fromX;
    y = fromY;
  }
  while (x > 0) pairs.push([--x, --y]);
  return pairs.reverse();
};

// Myers' diff: time grows with the lines times the changes, and memory with the changes squared.
const myers = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): Pair[] | undefined => {
  const n = a.length;
  const m = b.length;
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(n + m, mostChanges); d++) {
    const v = new Int32Array(2 * d + 1);
    trace.push(v);
    for (let k = -d; k <= d; k += 2) {
      let x =
        d === 0
          ? 0
          : fromBelow(trace, d, k)
            ? furthest(trace, d - 1, k + 1)
            : furthest(trace, d - 1, k - 1) + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      v[k + d] = x;
      if (x >= n && x - k >= m) return walked(trace, n, m);
    }
  }
  return undefined;
};

export const aligned = (
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): ReadonlyArray<Pair> | undefined => {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let tail = 0;
  while (
    tail < a.length - start &&
    tail < b.length - start &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const middle = myers(a.slice(start, a.length - tail), b.slice(start, b.length - tail));
  if (middle === undefined) return undefined;
  const shifted = ([before, after]: Pair): Pair => {
    if (before === undefined) return [undefined, after + start];
    if (after === undefined) return [before + start, undefined];
    return [before + start, after + start];
  };
  return [
    ...Array.from({ length: start }, (_, index): Pair => [index, index]),
    ...middle.map(shifted),
    ...Array.from({ length: tail }, (_, index): Pair => [
      a.length - tail + index,
      b.length - tail + index,
    ]),
  ];
};
