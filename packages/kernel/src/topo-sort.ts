export type Sorted<N> =
  | { readonly _tag: "Sorted"; readonly order: ReadonlyArray<N> }
  | { readonly _tag: "Cycle"; readonly cycle: ReadonlyArray<N> };

const cycleIn = <N>(
  left: ReadonlyArray<N>,
  after: (node: N) => ReadonlyArray<N>,
  placed: ReadonlySet<N>,
): ReadonlyArray<N> => {
  const path: N[] = [];
  let node = left[0];
  while (node !== undefined && !path.includes(node)) {
    path.push(node);
    node = after(node).find((first) => !placed.has(first));
  }
  return node === undefined ? path : path.slice(path.indexOf(node));
};

export const topoSort = <N>(
  nodes: ReadonlyArray<N>,
  after: (node: N) => ReadonlyArray<N>,
): Sorted<N> => {
  const placed = new Set<N>();
  const order: N[] = [];
  while (order.length < nodes.length) {
    const next = nodes.find(
      (node) => !placed.has(node) && after(node).every((first) => placed.has(first)),
    );
    if (next === undefined) {
      const left = nodes.filter((node) => !placed.has(node));
      return { _tag: "Cycle", cycle: cycleIn(left, after, placed) };
    }
    placed.add(next);
    order.push(next);
  }
  return { _tag: "Sorted", order };
};
