const unreadable = "a thrown value the host cannot turn into text";

export const messageOf = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.message : String(thrown);

export const textOf = (
  thrown: unknown,
  describe: (thrown: unknown) => string = messageOf,
): string => {
  try {
    return describe(thrown);
  } catch {
    return unreadable;
  }
};
