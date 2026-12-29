import type * as Html from "effect/ui/html/Html";
import type { BlockData } from "../api.ts";
import { highlight } from "../highlight.ts";
import { memo } from "../memo.ts";
import styles from "./markdown.module.css";

type Code = typeof BlockData.code.Type;

// A conversation draws the same code blocks on each update, so each is highlighted once while it
// stays among the last ones drawn and the code kept fits in 1 million characters.
const highlighted = memo(
  { entries: 200, characters: 1_000_000 },
  highlight,
  (lang, text) => `${lang}\0${text}`,
);

const syntaxClass = {
  keyword: styles.keyword,
  string: styles.string,
  comment: styles.comment,
  function: styles.function,
  number: styles.number,
  type: styles.type,
  variable: styles.variable,
  punctuation: styles.punctuation,
} as const;

export const codeElement = <M>(h: Html.H<M>, code: Code) => {
  const runs = highlighted(code.lang, code.text);
  return h.pre
    .class(styles.code)
    .attr("data-lang", code.lang)
    .children(
      h.code.children(
        runs === undefined
          ? code.text
          : runs.map(([text, syntax]) =>
              syntax === undefined ? text : h.span.class(syntaxClass[syntax]).children(text),
            ),
      ),
    );
};
