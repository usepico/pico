import { marked, type Token, type Tokens } from "marked";

const totalLimit = 300;
const unitLimit = 40;
const oldFormatLines = 20;

export const readmeFormat = `"# @usepico/<dir>", what it does, a concrete example, "## How it behaves" and, when needed, "## Watch out", in at most ${totalLimit} words and ${unitLimit} per paragraph, list item or table row (AGENTS.md "Plugin READMEs")`;

const oldFormat = /^Owns:/mu;
const hasWord = /[\p{L}\p{N}]/u;
const wordsIn = (text: string) => text.split(/\s+/u).filter((token) => hasWord.test(token)).length;

interface Unit {
  readonly kind: "paragraph" | "list item" | "table row";
  readonly text: string;
}

const unitsIn = (tokens: ReadonlyArray<Token>): ReadonlyArray<Unit> =>
  tokens.flatMap((token): ReadonlyArray<Unit> => {
    switch (token.type) {
      case "paragraph":
        return [{ kind: "paragraph", text: token.text }];
      case "blockquote":
        return unitsIn(token.tokens ?? []);
      case "table":
        return [token.header, ...token.rows].map((row) => ({
          kind: "table row",
          text: row.map((cell: { text: string }) => cell.text).join(" "),
        }));
      case "list":
        return token.items.flatMap((item: Tokens.ListItem) => {
          const own = (part: Token) => part.type === "text" || part.type === "paragraph";
          return [
            {
              kind: "list item" as const,
              text: item.tokens
                .filter(own)
                .map((part) => part.raw)
                .join(" "),
            },
            ...unitsIn(item.tokens.filter((part) => !own(part))),
          ];
        });
      default:
        return [];
    }
  });

const opening = (text: string) => `${text.trim().split(/\s+/u).slice(0, 4).join(" ")}…`;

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
  const total = wordsIn(text);
  return [
    ...(total > totalLimit
      ? [`${path} has ${total} words; cut it to ${totalLimit}: ${readmeFormat}.`]
      : []),
    ...unitsIn(marked.lexer(text)).flatMap((unit) => {
      const count = wordsIn(unit.text);
      return count > unitLimit
        ? [
            `${path} has a ${unit.kind} of ${count} words ("${opening(unit.text)}"); cut it to ${unitLimit}.`,
          ]
        : [];
    }),
  ];
};
