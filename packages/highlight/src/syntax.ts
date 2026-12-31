import styles from "./syntax.module.css";

export const syntaxClass = {
  keyword: styles.keyword,
  string: styles.string,
  comment: styles.comment,
  function: styles.function,
  number: styles.number,
  type: styles.type,
  variable: styles.variable,
  punctuation: styles.punctuation,
  inserted: styles.inserted,
  deleted: styles.deleted,
} as const;
