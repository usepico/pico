const limit = 3;

const partsOf = (name: string): ReadonlyArray<string> =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== "");

const tailsOf = (parts: ReadonlyArray<string>) =>
  parts.map((_, dropped) => ({ text: parts.slice(dropped).join("_"), dropped }));

const distance = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length] ?? 0;
};

const farness = (guess: ReadonlyArray<string>, name: string): number =>
  Math.min(
    ...tailsOf(guess).flatMap((wanted) =>
      tailsOf(partsOf(name)).map(
        (offered) => distance(wanted.text, offered.text) + wanted.dropped + offered.dropped,
      ),
    ),
  );

export const closestNames = (
  guess: string,
  names: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const parts = partsOf(guess);
  const cutoff = Math.max(2, Math.floor(parts.join("_").length / 3));
  return names
    .map((name) => ({ name, far: farness(parts, name) }))
    .filter(({ far }) => far <= cutoff)
    .toSorted((a, b) => a.far - b.far || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, limit)
    .map(({ name }) => name);
};
