export default [
  {
    id: "a catcher whose file is gone passes",
    file: "scripts/mutate-catchers.ts",
    find: "if (!exists(path))",
    replace: "if (false)",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a find that matches no text or two texts as stale",
    },
  },
  {
    id: "a typecheck catcher on a file needs no pinned line",
    file: "scripts/mutate-catchers.ts",
    find: `    return text === undefined
      ? []`,
    replace: `    return true
      ? []`,
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a typecheck catcher whose pinned line matches no line or two",
    },
  },
  {
    id: "a pinned line may match two lines",
    file: "scripts/mutate-catchers.ts",
    find: "return count === 1",
    replace: "return count >= 1",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a typecheck catcher whose pinned line matches no line or two",
    },
  },
  {
    id: "a pinned line may match no line",
    file: "scripts/mutate-catchers.ts",
    find: "return count === 1",
    replace: "return count <= 1",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a typecheck catcher whose pinned line matches no line or two",
    },
  },
  {
    id: "a single pinned line is not decoded",
    file: "scripts/mutate-catchers.ts",
    find: `typeof catcher.line === "string"
              ? [catcher.line]`,
    replace: `typeof catcher.line === "string"
              ? []`,
    catcher: { test: "scripts/mutate.test.ts", title: "decodes a catalog" },
  },
  {
    id: "a failed vitest test is no catch",
    file: "scripts/mutate-catchers.ts",
    find: `      kind: "failed",
      detail: \`\${failed.length} failed`,
    replace: `      kind: "passed",
      detail: \`\${failed.length} failed`,
    catcher: { test: "scripts/mutate-catchers.test.ts", title: "reads a failed test as failed" },
  },
  {
    id: "a vitest run that exits non-zero with no failed test passes",
    file: "scripts/mutate-catchers.ts",
    find: "if (run.code !== 0) {",
    replace: "if (false) {",
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads a non-zero exit with only passed tests as broken",
    },
  },
  {
    id: "a vitest run of no test passes",
    file: "scripts/mutate-catchers.ts",
    find: 'report.numPassedTests === 0 ? { kind: "empty" }',
    replace: 'false ? { kind: "empty" }',
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads exit 0 with no test as empty",
    },
  },
  {
    id: "one of the pinned lines is enough",
    file: "scripts/mutate-catchers.ts",
    find: "hits.every((hit) => hit !== undefined)",
    replace: "hits.some((hit) => hit !== undefined)",
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads an error on only one of its pinned lines as broken",
    },
  },
  {
    id: "an error anywhere in the pinned file is a catch",
    file: "scripts/mutate-catchers.ts",
    find: "error.file === path && error.line === line",
    replace: "error.file === path",
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads errors on other lines of its file as broken",
    },
  },
  {
    id: "an error in a sibling directory is a catch",
    file: "scripts/mutate-catchers.ts",
    find: "file === path || file.startsWith(`${path}/`)",
    replace: "file.startsWith(path)",
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads an error in a directory that only starts like its own as broken",
    },
  },
  {
    id: "a typecheck that fails elsewhere passes",
    file: "scripts/mutate-catchers.ts",
    find: 'if (run.code === 0) return { kind: "passed" };',
    replace: 'return { kind: "passed" };',
    catcher: {
      test: "scripts/mutate-catchers.test.ts",
      title: "reads an error in another file as broken",
    },
  },
];
