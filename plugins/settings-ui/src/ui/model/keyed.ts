export const without = <A>(
  all: Readonly<Record<string, A>>,
  key: string,
): Readonly<Record<string, A>> => {
  const { [key]: _, ...rest } = all;
  return rest;
};
