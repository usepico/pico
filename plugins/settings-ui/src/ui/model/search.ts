// Whether every word of the query is in the text, in any case. A query of no words matches all.
export const matches = (query: string, text: string): boolean => {
  const words = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "");
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
};
