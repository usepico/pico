import styles from "./syntax.module.css";

export { highlight, type Run, type Syntax } from "./highlight.ts";
export { languageOf } from "./language.ts";

export const syntaxClass = {
  keyword: styles.keyword,
  string: styles.string,
  comment: styles.comment,
  function: styles.function,
  number: styles.number,
  type: styles.type,
  variable: styles.variable,
  punctuation: styles.punctuation,
} as const;
