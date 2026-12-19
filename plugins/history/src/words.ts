// FTS5's unicode61 tokenizer splits text into runs of letters, digits, marks and private-use
// characters. CJK text has no spaces between words, so the index gets every CJK character as a
// token of its own, and a query matches CJK text as a run of single characters. Where spaces or
// symbols part two tokens and one is CJK, a gap token stands between them, so a run of CJK
// characters matches only where the text holds them side by side.
const cjkClass = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}`;
const gap = "\uE000";
const wordChar = String.raw`(?!\uE000)[\p{L}\p{N}\p{M}\p{Co}]`;
const tokenPattern = new RegExp(
  `(?=${wordChar})[${cjkClass}]|(?:(?![${cjkClass}])${wordChar})+`,
  "gu",
);
const isCjk = new RegExp(`^[${cjkClass}]$`, "u");

interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly cjk: boolean;
}

const tokensOf = (text: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = [];
  for (const match of text.matchAll(tokenPattern)) {
    const token = {
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      cjk: isCjk.test(match[0]),
    };
    const previous = tokens.at(-1);
    if (previous !== undefined && previous.end < token.start && (previous.cjk || token.cjk))
      tokens.push({ start: previous.end, end: token.start, text: gap, cjk: false });
    tokens.push(token);
  }
  return tokens;
};

export const indexedText = (text: string) =>
  tokensOf(text)
    .map((token) => token.text)
    .join(" ");

// unicode61 folds case, and removes diacritics from Latin letters but keeps kana voicing marks.
const fold = ({ text, cjk: single }: Token) =>
  single
    ? text
    : text
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{Mn}/gu, "");

export interface Term {
  readonly words: ReadonlyArray<string>;
  readonly folded: ReadonlyArray<string>;
  readonly prefix: boolean;
}

// A term of symbols alone has no token, so it is left out; a query of such terms matches nothing.
export const termsOf = (query: string): ReadonlyArray<Term> =>
  query
    .split(/\s+/u)
    .map(tokensOf)
    .filter((tokens) => tokens.length > 0)
    .map((tokens) => ({
      words: tokens.map(({ text }) => text),
      folded: tokens.map(fold),
      prefix: !(tokens.at(-1)?.cjk ?? false),
    }));

const quoted = (term: Term) => `"${term.words.join(" ")}"${term.prefix ? "*" : ""}`;

export const matchQuery = (terms: ReadonlyArray<Term>) => terms.map(quoted).join(" AND ");

export type Span = readonly [start: number, end: number];

const matchesAt = (tokens: ReadonlyArray<string>, at: number, { folded, prefix }: Term) =>
  folded.every((word, i) => {
    const token = tokens[at + i];
    if (token === undefined) return false;
    return prefix && i === folded.length - 1 ? token.startsWith(word) : token === word;
  });

// Where each term matches in text, as FTS5 matches it, in whole tokens as FTS5's highlight marks
// them. Index i of the answer holds the spans of terms[i].
export const spansOf = (
  text: string,
  terms: ReadonlyArray<Term>,
): ReadonlyArray<ReadonlyArray<Span>> => {
  const tokens = tokensOf(text);
  const folded = tokens.map(fold);
  return terms.map((term) =>
    folded.flatMap((_, at) => {
      if (!matchesAt(folded, at, term)) return [];
      const first = tokens[at];
      const last = tokens[at + term.words.length - 1];
      return first === undefined || last === undefined ? [] : [[first.start, last.end] as const];
    }),
  );
};
