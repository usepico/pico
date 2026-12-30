import { decodeHTMLStrict } from "entities/decode";
import type { MarkedToken, Token } from "marked";
import { marked } from "./marked.ts";
import { webHref } from "./web.ts";

export const destinations = (texts: ReadonlyArray<string>): ReadonlyArray<string> => {
  const found = new Set<string>();
  for (const text of texts) {
    // Parsing a reply of 42 KB takes about 5 ms, and most replies hold no image.
    if (!text.includes("![")) continue;
    const inAlt = new Set<Token>();
    void marked.walkTokens(marked.lexer(text), (token) => {
      const known = token as MarkedToken;
      if (known.type !== "image") return;
      if (inAlt.has(token)) return;
      const href = decodeHTMLStrict(known.href);
      if (webHref(href) === undefined) found.add(href);
      void marked.walkTokens(known.tokens, (inner) => void inAlt.add(inner));
    });
  }
  return [...found];
};
