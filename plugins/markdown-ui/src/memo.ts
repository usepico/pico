// compute, remembered for the last kept arguments it was called with.
export const memo = <A>(kept: number, compute: (key: string) => A) => {
  const known = new Map<string, A>();
  return (key: string): A => {
    if (known.has(key)) {
      const value = known.get(key) as A;
      known.delete(key);
      known.set(key, value);
      return value;
    }
    const value = compute(key);
    known.set(key, value);
    if (known.size > kept) known.delete(known.keys().next().value as string);
    return value;
  };
};
