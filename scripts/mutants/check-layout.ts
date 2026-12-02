export default [
  {
    id: "line caps: comments count as code",
    file: "scripts/line-caps.ts",
    find: "for (const { start, end } of ast.comments ?? [])",
    replace: "for (const { start, end } of [])",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "passes files at their cap however many blank and comment lines they hold",
    },
  },
  {
    id: "line caps: a test file may have 601",
    file: "scripts/line-caps.ts",
    find: "export const caps = { source: 300, test: 600 } as const;",
    replace: "export const caps = { source: 300, test: 601 } as const;",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "fails a test file over 600 code lines with the steps to shrink it",
    },
  },
  {
    id: "line caps: a source file gets the test cap",
    file: "scripts/line-caps.ts",
    find: "const cap = test ? caps.test : caps.source;",
    replace: "const cap = caps.test;",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "fails a source file over 300 code lines with the steps to split it by concept",
    },
  },
  {
    id: "line caps: a test/ helper gets the source cap",
    file: "scripts/check-layout.ts",
    find: String.raw`/\.test\.tsx?$/u.test(path) || /(?:^|\/)test\//u.test(path);`,
    replace: String.raw`/\.test\.tsx?$/u.test(path);`,
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "counts a test/ helper as test code",
    },
  },
  {
    id: "schema SQL: allowed anywhere",
    file: "scripts/check-layout.ts",
    find: `segments(path).includes("migrations")
    ? []`,
    replace: `true
    ? []`,
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: lowercase passes",
    file: "scripts/check-layout.ts",
    find: '  "giu",\n);',
    replace: '  "gu",\n);',
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: migrations/ fails too",
    file: "scripts/check-layout.ts",
    find: `segments(path).includes("migrations")
    ? []`,
    replace: `segments(path).includes("no-such-dir")
    ? []`,
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes schema SQL under migrations/ and in test code",
    },
  },
  {
    id: "owned imports: SqliteClient has no owner",
    file: "scripts/check-layout.ts",
    find: `  { module: "@effect/sql-sqlite-bun", owners: ["database.ts"] },\n`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails a value import of an owned module outside its owners",
    },
  },
  {
    id: "owned imports: type-only imports count",
    file: "scripts/check-layout.ts",
    find: "if (typeOnly || row === undefined",
    replace: "if (row === undefined",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes owners, type-only imports and test code",
    },
  },
  {
    id: "owned imports: a file under migrations/ is no owner",
    file: "scripts/check-layout.ts",
    find: "? segments(path).slice(0, -1).includes(owner.slice(0, -1))",
    replace: "? false",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes owners, type-only imports and test code",
    },
  },
  {
    id: "package.json: an imports field passes",
    file: "scripts/package-exports.ts",
    find: "  imports: Schema.optional(Schema.Unknown),\n",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails an imports field and a pattern in an exports key or target",
    },
  },
  {
    id: "package.json: a pattern in an exports key passes",
    file: "scripts/check-layout.ts",
    find: `...(key.includes("*") ? [key] : []),`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails an imports field and a pattern in an exports key or target",
    },
  },
  {
    id: "file names: utils.ts passes",
    file: "scripts/check-layout.ts",
    find: `  "utils.ts",\n`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails source code in a file named utils.ts",
    },
  },
  {
    id: "schema SQL: comments count",
    file: "scripts/check-layout.ts",
    find: "...schemaSqlProblems(path, code)",
    replace: "...schemaSqlProblems(path, text)",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes schema SQL under migrations/ and in test code",
    },
  },
  {
    id: "owned imports: a type specifier in export from counts as a value",
    file: "scripts/module-reaches.ts",
    find: '(specifier.type === "ExportSpecifier" && specifier.exportKind === "type")',
    replace: "false",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes owners, type-only imports and test code",
    },
  },
  {
    id: "owned imports: a template specifier in import() goes unseen",
    file: "scripts/module-reaches.ts",
    find: "? (node.quasis[0]?.value.cooked ?? undefined)",
    replace: "? undefined",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails a value import of an owned module outside its owners",
    },
  },
  {
    id: "schema SQL: any word after the keyword counts as a name",
    file: "scripts/check-layout.ts",
    find: "(?:\\.${sqlName})?\\s*${afterSqlName})`",
    replace: "(?:\\.${sqlName})?)`",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title:
        "passes schema SQL under migrations/ and in test code, and comments, queries and UI text anywhere",
    },
  },
  {
    id: "schema SQL: IF NOT EXISTS hides the name",
    file: "scripts/check-layout.ts",
    find: "(?:IF\\s+(?:NOT\\s+)?EXISTS\\s+)?",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: a quoted name is not a name",
    file: "scripts/check-layout.ts",
    find: '|"[^"\\n]+"',
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: an interpolated name is not a name",
    file: "scripts/check-layout.ts",
    find: "|\\$\\{[^}\\n]+\\}",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: a backtick-quoted name is not a name",
    file: "scripts/check-layout.ts",
    find: "|\\\\?\\x60[^\\x60\\n]+\\x60",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: a backtick escaped in a template is not a quote",
    file: "scripts/check-layout.ts",
    find: "|\\\\?\\x60[^",
    replace: "|\\x60[^",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: a single-quoted name is not a name",
    file: "scripts/check-layout.ts",
    find: "|\\\\?'[^'\\n]+'",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
];
