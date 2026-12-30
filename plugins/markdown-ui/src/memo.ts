export const memo = <Args extends ReadonlyArray<unknown>, A>(
  limits: { readonly entries: number; readonly characters: number },
  compute: (...args: Args) => A,
  keyOf: (...args: NoInfer<Args>) => string,
) => {
  const known = new Map<string, A>();
  let characters = 0;
  return (...args: Args): A => {
    const key = keyOf(...args);
    if (known.has(key)) {
      const value = known.get(key) as A;
      known.delete(key);
      known.set(key, value);
      return value;
    }
    const value = compute(...args);
    known.set(key, value);
    characters += key.length;
    for (const oldest of known.keys()) {
      if (known.size <= 1 || (known.size <= limits.entries && characters <= limits.characters))
        break;
      known.delete(oldest);
      characters -= oldest.length;
    }
    return value;
  };
};
