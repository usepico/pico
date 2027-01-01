import { StreamTokenizer, isSupportedLanguage, type ThemedToken } from "@pierre/highlights";
import { cssVariables } from "@pierre/highlights/themes";

export type Syntax =
  | "keyword"
  | "string"
  | "comment"
  | "function"
  | "number"
  | "type"
  | "variable"
  | "punctuation"
  | "inserted"
  | "deleted";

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
  ["title", "function"],
  ["tag", "function"],
  ["attribute", "number"],
  ["selector", "type"],
  ["label", "type"],
  ["link", "string"],
  ["text-literal", "string"],
  ["diff-plus", "inserted"],
  ["diff-minus", "deleted"],
]);

const variable = /^var\(--hls-([a-z-]+)\)$/u;

const aliases: Readonly<Record<string, string>> = {
  console: "shellsession",
  "sh-session": "shellsession",
  python3: "python",
};

export interface Slices {
  readonly covered: number;
  readonly done: boolean;
  step: (size: number) => ReadonlyArray<Run>;
  dispose: () => void;
}

const nameOf = (lang: string) => {
  const name = aliases[lang.toLowerCase()] ?? lang.toLowerCase();
  return name === "ansi" || !isSupportedLanguage(name) ? undefined : name;
};

export const isHighlighted = (lang: string) => nameOf(lang) !== undefined;

// Gives the runs of highlight a slice of the text at a time, so that a view can give the main
// thread back between slices. A line longer than longestLine stays plain. The runs cover the text
// up to covered; call dispose when the view goes away.
export const slices = (lang: string, text: string, longestLine?: number): Slices | undefined => {
  const name = nameOf(lang);
  if (name === undefined) return undefined;
  const tokenizer = new StreamTokenizer({
    lang: name,
    theme: cssVariables,
    ...(longestLine === undefined ? {} : { tokenizeMaxLineLength: longestLine }),
  });
  let pushed = 0;
  let covered = 0;
  let done = false;
  const take = (lines: ReadonlyArray<ReadonlyArray<ThemedToken>>, runs: Array<Run>) => {
    for (const token of lines.flat()) {
      if (token.offset > covered) runs.push([text.slice(covered, token.offset), undefined]);
      const kind = token.color === undefined ? undefined : variable.exec(token.color)?.[1];
      runs.push([
        token.content,
        kind === undefined
          ? undefined
          : (syntaxOf.get(kind) ?? syntaxOf.get(kind.split("-", 1)[0] ?? kind)),
      ]);
      covered = token.offset + token.content.length;
    }
  };
  const settle = (runs: Array<Run>) => {
    let next = covered;
    while (next < pushed && (text[next] === "\n" || text[next] === "\r")) next++;
    if (next > covered) runs.push([text.slice(covered, next), undefined]);
    covered = next;
  };
  return {
    get covered() {
      return covered;
    },
    get done() {
      return done;
    },
    step: (size) => {
      const runs: Array<Run> = [];
      if (done) return runs;
      const newline = text.indexOf("\n", Math.min(pushed + size, text.length) - 1);
      const end = newline === -1 ? text.length : newline + 1;
      take(tokenizer.pushCode(text.slice(pushed, end)), runs);
      pushed = end;
      if (pushed >= text.length) {
        take(tokenizer.end(), runs);
        tokenizer.dispose();
        if (covered < text.length) runs.push([text.slice(covered), undefined]);
        covered = text.length;
        done = true;
      } else settle(runs);
      return runs;
    },
    dispose: () => {
      if (!done) tokenizer.dispose();
      done = true;
    },
  };
};

// The runs joined give back the text, byte for byte, so that a view may draw them in place of the
// text. A language the library does not know, and ansi, give no runs: show the text as it is.
export const highlight = (lang: string, text: string): ReadonlyArray<Run> | undefined => {
  const source = slices(lang, text);
  return source?.step(Number.POSITIVE_INFINITY);
};
