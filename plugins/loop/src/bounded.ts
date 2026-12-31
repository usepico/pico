const characters = new Intl.Segmenter();
const lineBreaks = /\s*(?:\r\n|[\n\r\u0085\v\f\u2028\u2029])\s*/gu;

// At most limit UTF-16 units, so also at most that many code points and graphemes, cut between graphemes.
export const bounded = (line: string, limit: number) => {
  if (line.length <= limit) return line;
  const end = characters.segment(line).containing(limit)?.index || limit;
  return line.slice(0, end).replace(/\p{Surrogate}$/u, "");
};

// One trimmed line of at most limit UTF-16 units, for text a model writes: each line break and the
// space around it becomes one space.
export const boundedLine = (text: string, limit: number) =>
  bounded(text.trim().replace(lineBreaks, " "), limit).trimEnd();
