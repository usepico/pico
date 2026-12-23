const reachable = <N>(start: N, after: (node: N) => ReadonlyArray<N>): ReadonlySet<N> => {
  const seen = new Set<N>();
  const visit = [start];
  for (let node = visit.pop(); node !== undefined; node = visit.pop())
    for (const next of after(node))
      if (!seen.has(next)) {
        seen.add(next);
        visit.push(next);
      }
  return seen;
};

export const topoSort = <N>(
  nodes: ReadonlyArray<N>,
  after: (node: N) => ReadonlyArray<N>,
): { readonly order: ReadonlyArray<N>; readonly cycles: ReadonlyArray<ReadonlyArray<N>> } => {
  const reach = new Map(nodes.map((node) => [node, reachable(node, after)] as const));
  const reaches = (from: N, to: N) => reach.get(from)?.has(to) === true;
  const placed = new Set<N>();
  const cycles: Array<ReadonlyArray<N>> = [];
  for (const node of nodes)
    if (!placed.has(node) && reaches(node, node)) {
      const cycle = nodes.filter((other) => reaches(node, other) && reaches(other, node));
      for (const member of cycle) placed.add(member);
      cycles.push(cycle);
    }
  const ready = () =>
    nodes.find((node) => !placed.has(node) && after(node).every((first) => placed.has(first)));
  const order: N[] = [];
  for (let next = ready(); next !== undefined; next = ready()) {
    placed.add(next);
    order.push(next);
  }
  return { order, cycles };
};

export const shortestCycle = <N>(
  start: N,
  after: (node: N) => ReadonlyArray<N>,
): ReadonlyArray<N> | undefined => {
  const seen = new Set<N>([start]);
  let level: ReadonlyArray<ReadonlyArray<N>> = [[]];
  while (level.length > 0) {
    const next: Array<ReadonlyArray<N>> = [];
    for (const path of level)
      for (const node of after(path.at(-1) ?? start)) {
        if (node === start) return path;
        if (!seen.has(node)) {
          seen.add(node);
          next.push([...path, node]);
        }
      }
    level = next;
  }
  return undefined;
};
