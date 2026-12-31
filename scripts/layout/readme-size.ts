const totalLimit = 300;
const unitLimit = 40;
const oldFormatLines = 20;

export const readmeFormat = `"# @usepico/<dir>", what it does, a concrete example, "## How it behaves" and, when needed, "## Watch out", in at most ${totalLimit} words and ${unitLimit} per paragraph, list item or table row (AGENTS.md "Plugin READMEs")`;

const oldFormat = /^Owns:/mu;
const hasWord = /[\p{L}\p{N}]/u;
const fence = /^\s*```/u;
const listItem = /^\s*(?:[-*+]|\d+\.)\s/u;
const tableRow = /^\s*\|/u;

const wordsIn = (text: string) => text.split(/\s+/u).filter((token) => hasWord.test(token)).length;

interface Unit {
  readonly kind: "paragraph" | "list item" | "table row";
  readonly line: number;
  readonly words: number;
}

const unitsOf = (text: string) => {
  const units: Unit[] = [];
  let code = 0;
  let fenced = false;
  let open: { kind: Unit["kind"]; line: number; text: string } | undefined;
  const flush = () => {
    if (open !== undefined)
      units.push({ kind: open.kind, line: open.line, words: wordsIn(open.text) });
    open = undefined;
  };
  for (const [at, line] of text.split("\n").entries()) {
    const number = at + 1;
    if (fenced) {
      if (fence.test(line)) fenced = false;
      else code += wordsIn(line);
    } else if (fence.test(line)) {
      flush();
      fenced = true;
    } else if (line.trim() === "") flush();
    else if (tableRow.test(line)) {
      flush();
      units.push({ kind: "table row", line: number, words: wordsIn(line) });
    } else if (listItem.test(line)) {
      flush();
      open = { kind: "list item", line: number, text: line };
    } else if (open === undefined) open = { kind: "paragraph", line: number, text: line };
    else open.text += ` ${line}`;
  }
  flush();
  return { units, code };
};

export const readmeSizeProblems = (path: string, text: string): ReadonlyArray<string> => {
  // TODO: delete this branch, and the paragraph of AGENTS.md "Plugin READMEs" that starts "Until every README is converted", once no README has an "Owns:" line.
  if (oldFormat.test(text)) {
    const lines = text.replace(/\n$/u, "").split("\n").length;
    return lines > oldFormatLines
      ? [
          `${path} has ${lines} lines; cut it to ${oldFormatLines}, or rewrite it in the new format: ${readmeFormat}.`,
        ]
      : [];
  }
  const { units, code } = unitsOf(text);
  const total = code + units.reduce((sum, unit) => sum + unit.words, 0);
  return [
    ...(total > totalLimit
      ? [`${path} has ${total} words; cut it to ${totalLimit}: ${readmeFormat}.`]
      : []),
    ...units
      .filter((unit) => unit.words > unitLimit)
      .map(
        (unit) =>
          `${path}:${unit.line} has a ${unit.kind} of ${unit.words} words; cut it to ${unitLimit}.`,
      ),
  ];
};
