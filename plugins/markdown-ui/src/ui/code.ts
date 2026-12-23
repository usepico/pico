import type * as Html from "effect/ui/html/Html";
import type { BlockData } from "../api.ts";
import { highlight } from "../highlight.ts";
import { memo } from "../memo.ts";
import styles from "./markdown.module.css";

type Code = typeof BlockData.code.Type;

// A conversation draws the same code blocks on each update, so each is highlighted once while it
// stays among the last ones drawn.
const highlighted = memo(200, (id) => {
  const at = id.indexOf("\0");
  return highlight(id.slice(0, at), id.slice(at + 1));
});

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

// A code block, its text colored by the syntax tokens when highlights knows its language.
export const codeElement = <M>(h: Html.H<M>, code: Code) => {
  const runs = highlighted(`${code.lang}\0${code.text}`);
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
