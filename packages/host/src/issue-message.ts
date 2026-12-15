import * as SchemaIssue from "effect/SchemaIssue";

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

export const messageOf = (issue: SchemaIssue.Issue): string =>
  formatter(issue)
    .issues.map(({ path, message }) =>
      path === undefined || path.length === 0
        ? message
        : `${path.map(String).join(".")}: ${message}`,
    )
    .join("; ");
