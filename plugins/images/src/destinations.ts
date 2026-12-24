import { decodeHTMLStrict } from "entities/decode";
import { Marked, type MarkedToken, type Token } from "marked";

// The options of pico/markdown-ui's parser, so that both read the same destinations.
const marked = new Marked({ gfm: true, breaks: true });

// Each distinct destination of the images a markdown text shows, in order. An image inside another
// one's alt text does not show.
export const destinations = (text: string): ReadonlyArray<string> => {
  const found = new Set<string>();
  const inAlt = new Set<Token>();
  void marked.walkTokens(marked.lexer(text), (token) => {
    const known = token as MarkedToken;
    if (known.type !== "image") return;
    if (!inAlt.has(token)) found.add(decodeHTMLStrict(known.href));
    void marked.walkTokens(known.tokens, (inner) => void inAlt.add(inner));
  });
  return [...found];
};
