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
    find: "(?:packages\\/[^/]+\\/src|scripts)",
    replace: "(?:packages\\/[^/]+\\/src)",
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
    id: "an added line that starts with ++ names a file",
    file: "scripts/mutate-changed.ts",
    find: 'else if (header && line.startsWith("+++ "))',
    replace: 'else if (line.startsWith("+++ "))',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a .tsx file parses without JSX",
    file: "scripts/mutate-changed.ts",
    find: 'path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"]',
    replace: '["typescript"]',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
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
    id: "a mutant unchanged since base counts",
    file: "scripts/mutate-changed.ts",
    find: "(_, index) => !before.some((entry) => isDeepStrictEqual(entry, entries[index])),",
    replace: "() => true,",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "an also edit covers its file",
    file: "scripts/mutate-changed.ts",
    find: "mutants.filter(({ edits: [first] }) => first?.file === path)",
    replace: "mutants.filter(({ edits }) => edits.some(({ file }) => file === path))",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "--changed checks a tree with changes",
    file: "scripts/mutate-changed.ts",
    find: '  if (changes.length > 0)\n    return { kind: "dirty", files: changes.map(({ status, path }) => `${status} ${path}`) };\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "refuses a tree with changes before it reads a file",
    },
  },
  {
    id: "added mutants with no changed source file are nothing to check",
    file: "scripts/mutate-changed.ts",
    find: "if (sources.length === 0 && mutants.length === 0)",
    replace: "if (sources.length === 0)",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "added mutants do not run",
    file: "scripts/mutate-changed.ts",
    find: "mutants.length > 0 ? await run(mutants, workspace, applied) : undefined",
    replace: "undefined",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "a covered file counts as uncovered",
    file: "scripts/mutate-changed.ts",
    find: "if (ids.length === 0) uncovered.push(path);",
    replace: "uncovered.push(path);",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "passes when every changed source file has an added mutant and its catcher catches it",
    },
  },
  {
    id: "the listing leaves out a file's mutants",
    file: "scripts/mutate-changed.ts",
    find: 'ids.length > 0 ? ids : ["no added or changed mutant"]',
    replace: '["no added or changed mutant"]',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "the failure leaves out what to do",
    file: "scripts/mutate-changed.ts",
    find: '              "Add a mutant for each new or changed behavior in these files to the package\'s catalog (packages/<package>/test/mutants/, or scripts/mutants/ for scripts), with `file` set to the source file and the test that pins the behavior as its catcher. No flag, comment or list skips a file.",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "an uncovered file passes",
    file: "scripts/mutate-changed.ts",
    find: "    gated.uncovered.length === 0 &&\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a survivor passes",
    file: "scripts/mutate-changed.ts",
    find: "exitCode(gated.report) === 0",
    replace: "true",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "nothing to check fails",
    file: "scripts/mutate-changed.ts",
    find: '  gated.kind === "nothing" ||\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
];
