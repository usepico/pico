const preferred = ["title", "command", "path", "url"] as const;
const longest = 200;

// The one value of a tool's input that says what the call did: its title, command, path or url, else the
// first text in it, cut to its first line and to a length a step's row can show.
export const argumentOf = (input: unknown): string | undefined => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const values: Readonly<Record<string, unknown>> = Object.fromEntries(Object.entries(input));
  const text =
    preferred
      .map((key) => values[key])
      .find((value) => typeof value === "string" && value.trim() !== "") ??
    Object.values(values).find((value): value is string => typeof value === "string");
  return typeof text === "string" ? firstLine(text) : undefined;
};

const firstLine = (text: string) => {
  const line = text.split(/\r?\n/u, 1)[0] ?? "";
  return line.length > longest ? `${line.slice(0, longest)}…` : line;
};
