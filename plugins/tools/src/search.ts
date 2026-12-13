import type { RegisteredTool } from "./registry.ts";

const k1 = 1.2;
const b = 0.75;
const limit = 5;

const termsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term !== "");

const searchText = ({ tool, group, action, description, input }: RegisteredTool) => {
  const properties = input["properties"];
  const fields =
    typeof properties === "object" && properties !== null && !Array.isArray(properties)
      ? Object.keys(properties)
      : [];
  return [tool, group, action, description, ...fields].join(" ");
};

// BM25 with Lucene's idf, which stays positive when a term is in every tool.
export const search = (
  tools: ReadonlyArray<RegisteredTool>,
  query: string,
): ReadonlyArray<RegisteredTool> => {
  const documents = tools.map((tool) => ({ tool, terms: termsOf(searchText(tool)) }));
  const average =
    documents.reduce((sum, { terms }) => sum + terms.length, 0) / Math.max(documents.length, 1);
  const asked = [...new Set(termsOf(query))];
  const idf = new Map(
    asked.map((term) => {
      const having = documents.filter(({ terms }) => terms.includes(term)).length;
      return [term, Math.log(1 + (documents.length - having + 0.5) / (having + 0.5))];
    }),
  );
  const exact = query.trim().toLowerCase();
  return documents
    .map(({ tool, terms }) => ({
      tool,
      exact: tool.tool.toLowerCase() === exact,
      score: asked.reduce((sum, term) => {
        const frequency = terms.filter((each) => each === term).length;
        const norm = k1 * (1 - b + (b * terms.length) / average);
        return sum + ((idf.get(term) ?? 0) * frequency * (k1 + 1)) / (frequency + norm);
      }, 0),
    }))
    .filter(({ exact, score }) => exact || score > 0)
    .toSorted(
      (x, y) =>
        Number(y.exact) - Number(x.exact) ||
        y.score - x.score ||
        (x.tool.tool < y.tool.tool ? -1 : x.tool.tool > y.tool.tool ? 1 : 0),
    )
    .slice(0, limit)
    .map(({ tool }) => tool);
};
