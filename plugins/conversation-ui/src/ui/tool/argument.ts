const preferred = ["title", "command", "path", "url"] as const;
const longest = 200;

// The one text of a tool's input that says what the call did: its title, command, path or url, else
// the first text in it. Blank texts do not count. Cut to its first line and to a length a row can show.
export const argumentOf = (input: unknown): string | undefined => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const values: Readonly<Record<string, unknown>> = Object.fromEntries(Object.entries(input));
  const texts = (keys: readonly string[]) =>
    keys.flatMap((key) => {
      const value = values[key];
      return typeof value === "string" && value.trim() !== "" ? [value.trim()] : [];
    });
  const text = texts(preferred)[0] ?? texts(Object.keys(values))[0];
  return text === undefined ? undefined : firstLine(text);
};

const firstLine = (text: string) => {
  const line = text.split(/\r?\n/u, 1)[0] ?? "";
  return line.length > longest ? `${line.slice(0, longest)}…` : line;
};
