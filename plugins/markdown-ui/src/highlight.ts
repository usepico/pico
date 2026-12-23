import { codeToTokens, isSupportedLanguage, type Theme } from "@pierre/highlights";

// The syntax token a run's color names, by the first part of its highlights kind.
export type Syntax =
  | "keyword"
  | "string"
  | "comment"
  | "function"
  | "number"
  | "type"
  | "variable"
  | "punctuation";

// One run of a code block's text, with the syntax token it takes its color from, if any.
export type Run = readonly [text: string, syntax: Syntax | undefined];

const syntaxOf = new Map<string, Syntax>([
  ["keyword", "keyword"],
  ["string", "string"],
  ["comment", "comment"],
  ["function", "function"],
  ["constructor", "function"],
  ["number", "number"],
  ["boolean", "number"],
  ["constant", "number"],
  ["type", "type"],
  ["namespace", "type"],
  ["variable", "variable"],
  ["property", "variable"],
  ["punctuation", "punctuation"],
  ["operator", "punctuation"],
]);

// @pierre/highlights' cssVariables theme, which gives each run's color as var(--hls-<kind>); its
// themes module, which holds it, also holds every other theme.
const cssVariables: Theme = {
  name: "CSS Variables",
  appearance: "dark",
  cssVariables: true,
  style: {},
};

const variable = /^var\(--hls-([a-z]+)/u;

const aliases: Readonly<Record<string, string>> = {
  console: "shellsession",
  "sh-session": "shellsession",
  python3: "python",
};

const maxLength = 100_000;
const maxLines = 3_000;

// The text as runs with their syntax tokens, or undefined when the language is not one highlights
// knows or the text is too long to highlight.
export const highlight = (lang: string, text: string): ReadonlyArray<Run> | undefined => {
  const name = aliases[lang.toLowerCase()] ?? lang.toLowerCase();
  if (name === "ansi" || !isSupportedLanguage(name)) return undefined;
  if (text.length > maxLength || text.split("\n").length > maxLines) return undefined;
  const runs: Array<Run> = [];
  let at = 0;
  for (const token of codeToTokens(text, { lang: name, theme: cssVariables }).tokens.flat()) {
    if (token.offset > at) runs.push([text.slice(at, token.offset), undefined]);
    const kind = token.color === undefined ? undefined : variable.exec(token.color)?.[1];
    runs.push([token.content, kind === undefined ? undefined : syntaxOf.get(kind)]);
    at = token.offset + token.content.length;
  }
  if (at < text.length) runs.push([text.slice(at), undefined]);
  return runs;
};
