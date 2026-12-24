const isJson = (source: string) => {
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
};

// Works on the text, not the parsed value, which would lose a large number's digits and a repeated key.
export const indented = (source: string) => {
  if (!isJson(source)) return source;
  const budget = source.length * 4 + 64 * 1024;
  let out = "";
  let depth = 0;
  let opened = false;
  let inString = false;
  let escaped = false;
  const newline = () => `\n${"  ".repeat(depth)}`;
  for (const character of source) {
    if (inString) {
      out += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (/\s/u.test(character)) continue;
    const closing = character === "}" || character === "]";
    if (opened && !closing) out += newline();
    if (closing) depth--;
    if (closing && !opened) out += newline();
    opened = false;
    if (character === '"') inString = true;
    if (character === "{" || character === "[") {
      depth++;
      opened = true;
    }
    out += character === "," ? `,${newline()}` : character === ":" ? ": " : character;
    if (out.length > budget) return source;
  }
  return out;
};
