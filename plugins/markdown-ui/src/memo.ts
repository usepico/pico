export const memo = <Args extends ReadonlyArray<unknown>, A>(
  kept: number,
  compute: (...args: Args) => A,
  keyOf: (...args: NoInfer<Args>) => string,
) => {
  const known = new Map<string, A>();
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
    if (known.size > kept) known.delete(known.keys().next().value as string);
    return value;
  };
};
