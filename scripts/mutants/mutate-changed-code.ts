export default [
  {
    id: "a test file is a source file",
    file: "scripts/mutate-changed.ts",
    find: "  !testFile.test(path) &&\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "leaves test files, test helpers and mutant catalogs out of the source files",
    },
  },
  {
    id: "a test helper is a source file",
    file: "scripts/mutate-changed.ts",
    find: "  !helperDir.test(path) &&\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "leaves test files, test helpers and mutant catalogs out of the source files",
    },
  },
  {
    id: "a mutant catalog is a source file",
    file: "scripts/mutate-changed.ts",
    find: " &&\n  !catalogGlobs.some((glob) => new Bun.Glob(glob).match(path));",
    replace: ";",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "leaves test files, test helpers and mutant catalogs out of the source files",
    },
  },
  {
    id: "scripts are not source files",
    file: "scripts/mutate-changed.ts",
    find: "(?:(?:apps|packages|plugins)\\/[^/]+\\/src|scripts)",
    replace: "(?:(?:apps|packages|plugins)\\/[^/]+\\/src)",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a hunk adds one line whatever its count",
    file: "scripts/mutate-changed.ts",
    find: "{ length: Number(count) }",
    replace: "{ length: 1 }",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
  {
    id: "a hunk without a count adds no line",
    file: "scripts/mutate-changed.ts",
    find: 'count = "1"',
    replace: 'count = "0"',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a .tsx file parses without JSX",
    file: "scripts/mutate-changed.ts",
    find: 'path.endsWith(".tsx") ? (["jsx"] as const) : []',
    replace: "[]",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "reads decorators, accessor fields, import defer and JSX as the TypeScript compiler does",
    },
  },
  {
    id: "a comment line is code",
    file: "scripts/mutate-changed.ts",
    find: "    ...(ast.comments ?? []),\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "says there is nothing to check when a change adds only comments, imports and re-exports",
    },
  },
  {
    id: "an import is code",
    file: "scripts/mutate-changed.ts",
    find: '        statement.type === "ImportDeclaration" ||\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "says there is nothing to check when a change adds only comments, imports and re-exports",
    },
  },
  {
    id: "export * from is code",
    file: "scripts/mutate-changed.ts",
    find: '        statement.type === "ExportAllDeclaration" ||\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "says there is nothing to check when a change adds only comments, imports and re-exports",
    },
  },
  {
    id: "export { x } from is code",
    file: "scripts/mutate-changed.ts",
    find: '(statement.type === "ExportNamedDeclaration" && statement.source !== null)',
    replace: "false",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "says there is nothing to check when a change adds only comments, imports and re-exports",
    },
  },
  {
    id: "every named export is quiet",
    file: "scripts/mutate-changed.ts",
    find: '(statement.type === "ExportNamedDeclaration" && statement.source !== null)',
    replace: 'statement.type === "ExportNamedDeclaration"',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a multi-line import or comment shifts the lines after it",
    file: "scripts/mutate-changed.ts",
    find: 'if (chars[at] !== "\\n") chars[at] = " ";',
    replace: 'chars[at] = " ";',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "says there is nothing to check when a change adds only comments, imports and re-exports",
    },
  },
  {
    id: "a newline in a path hides the file",
    file: "scripts/mutate-changed.ts",
    find: "\\.tsx?$/su;",
    replace: "\\.tsx?$/u;",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a rename reads as two files",
    file: "scripts/mutate-changed.ts",
    find: 'status.startsWith("R")',
    replace: 'status === "R"',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
  {
    id: "a renamed file is read at its old path",
    file: "scripts/mutate-changed.ts",
    find: '{ from: path, to: fields.shift() ?? "" }',
    replace: '{ from: fields.shift() ?? "", to: path }',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
  {
    id: "a deleted file is read",
    file: "scripts/mutate-changed.ts",
    find: '    else if (status !== "D") files.push({ from: path, to: path });\n',
    replace: "    else files.push({ from: path, to: path });\n",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
  {
    id: "a type change reads as an edit of the old file",
    file: "scripts/mutate-changed.ts",
    find: 'status === "A" || status === "T"',
    replace: 'status === "A"',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "names each source file whose committed content gained code",
    },
  },
  {
    id: "an added file gains no line",
    file: "scripts/mutate-changed.ts",
    find: 'from === undefined\n        ? text.split("\\n").map((_, index) => index + 1)\n        : addedLines(change.patch(from, path))',
    replace: "addedLines(change.patch(from ?? path, path))",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a decorator makes the file unreadable",
    file: "scripts/mutate-changed.ts",
    find: '  "decorators",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "reads decorators, accessor fields, import defer and JSX as the TypeScript compiler does",
    },
  },
  {
    id: "an accessor field makes the file unreadable",
    file: "scripts/mutate-changed.ts",
    find: '  "decoratorAutoAccessors",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "reads decorators, accessor fields, import defer and JSX as the TypeScript compiler does",
    },
  },
  {
    id: "import defer makes the file unreadable",
    file: "scripts/mutate-changed.ts",
    find: '  "deferredImportEvaluation",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title:
        "reads decorators, accessor fields, import defer and JSX as the TypeScript compiler does",
    },
  },
  {
    id: "a file the parser cannot read gains no code",
    file: "scripts/mutate-changed.ts",
    find: "return { code: nonBlank(text), unparsed: String(error) };",
    replace: "return { code: new Set<number>(), unparsed: String(error) };",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts every added non-blank line as code in a file the parser cannot read",
    },
  },
  {
    id: "a file the parser cannot read stops the gate",
    file: "scripts/mutate-changed.ts",
    find: "return { code: nonBlank(text), unparsed: String(error) };",
    replace: "throw error;",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts every added non-blank line as code in a file the parser cannot read",
    },
  },
  {
    id: "a blank line added to a file the parser cannot read is code",
    file: "scripts/mutate-changed.ts",
    find: "return { code: nonBlank(text), unparsed: String(error) };",
    replace:
      'return { code: new Set(text.split("\\n").map((_, index) => index + 1)), unparsed: String(error) };',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts every added non-blank line as code in a file the parser cannot read",
    },
  },
];
