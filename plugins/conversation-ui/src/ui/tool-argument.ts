const preferred = ["command", "path", "url"] as const;

// The one value of a tool's input that says what the call did: its command, path or url, else the
// first text in it.
export const argumentOf = (input: unknown): string | undefined => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const values: Readonly<Record<string, unknown>> = Object.fromEntries(Object.entries(input));
  for (const key of preferred) {
    const value = values[key];
    if (typeof value === "string") return value;
  }
  return Object.values(values).find((value): value is string => typeof value === "string");
};
