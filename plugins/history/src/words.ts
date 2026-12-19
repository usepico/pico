// FTS5's unicode61 tokenizer splits text into runs of letters, digits, marks and private-use
// characters. CJK text has no spaces between words, so the index gets every CJK character as a
// token of its own, and a query matches CJK text as a run of single characters. Where spaces or
// symbols part two tokens and one is CJK, a gap token stands between them, so a run of CJK
// characters matches only where the text holds them side by side.
const cjkClass = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}`;
const gap = "\uE000";
const wordChar = String.raw`(?!\uE000)[\p{L}\p{N}\p{M}\p{Co}]`;
const tokenPattern = new RegExp(
  `(?<cjk>[${cjkClass}])|(?<mark>(?<=[${cjkClass}]\\p{M}*)\\p{M})|(?:(?![${cjkClass}])${wordChar})+`,
  "gu",
);

// unicode61 takes the marks that follow CJK characters, such as kana voicing marks and variation
// selectors, for separators, so each becomes a private-use character of its own.
const markToken = (mark: string) => {
  const code = mark.codePointAt(0) ?? 0;
  return String.fromCodePoint((code < 0x10000 ? 0xf0000 : 0x100000) + (code & 0xffff));
};

interface Token {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  // A CJK character, a mark after one, or a gap: matched exactly, never as a prefix.
  readonly exact: boolean;
}

const tokenOf = (match: RegExpExecArray): Token => {
  const [text] = match;
  const start = match.index;
  const end = start + text.length;
  if (match.groups?.["cjk"] !== undefined) return { start, end, text, exact: true };
  if (match.groups?.["mark"] !== undefined)
    return { start, end, text: markToken(text), exact: true };
  return { start, end, text, exact: false };
};

const tokensOf = (text: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = [];
  for (const match of text.matchAll(tokenPattern)) {
    const token = tokenOf(match);
    const previous = tokens.at(-1);
    if (previous !== undefined && previous.end < token.start && (previous.exact || token.exact))
      tokens.push({ start: previous.end, end: token.start, text: gap, exact: true });
    tokens.push(token);
  }
  return tokens;
};

export const indexedText = (text: string) =>
  tokensOf(text)
    .map((token) => token.text)
    .join(" ");

// The combining diacritics unicode61 drops wherever they stand, measured with fts5vocab.
const droppedMarks =
  /[\u0300-\u0304\u0306-\u030C\u030F\u0311\u031B\u0323-\u0328\u032D\u032E\u0330\u0331]/gu;

// unicode61 lowercases, and folds a Latin letter with one diacritic to its base letter.
const foldChar = (char: string) => {
  const lower = char.toLowerCase();
  if (!/\p{Script=Latin}/u.test(char)) return lower;
  const [base, mark, ...rest] = lower.normalize("NFD");
  return base !== undefined && mark !== undefined && rest.length === 0 && /\p{M}/u.test(mark)
    ? base
    : lower;
};

const fold = ({ text, exact }: Token) =>
  exact ? text : Array.from(text, foldChar).join("").replace(droppedMarks, "");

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
      prefix: !(tokens.at(-1)?.exact ?? true),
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
