export default [
  {
    id: "a test's body does not count",
    file: "scripts/split-proof.ts",
    find: "shape: shapeOf([...shapes, value]),",
    replace: "shape: shapeOf([...shapes, value.arguments[0]]),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test whose body changed as changed",
    },
  },
  {
    id: "positions count as a change",
    file: "scripts/split-proof.ts",
    find: `  "start",
  "end",
  "loc",
`,
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "raw spellings count as a change",
    file: "scripts/split-proof.ts",
    find: `  "extra",
`,
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "comments count as a change",
    file: "scripts/split-proof.ts",
    find: `  "leadingComments",
  "trailingComments",
  "innerComments",
`,
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "a test call must start at it",
    file: "scripts/split-proof.ts",
    find: 'if (root === "it" || root === "test") {',
    replace: 'if (root === "it") {',
    catcher: { test: "scripts/split-proof.test.ts", title: "sees a change to a skip" },
  },
  {
    id: "a call in the chain hides its root",
    file: "scripts/split-proof.ts",
    find: `      : node.type === "CallExpression"
        ? chainRoot(node.callee)
        : undefined;`,
    replace: "      : undefined;",
    catcher: { test: "scripts/split-proof.test.ts", title: "sees a change to an it.each table" },
  },
  {
    id: "a member in the chain hides its root",
    file: "scripts/split-proof.ts",
    find: `    : node.type === "MemberExpression"
      ? chainRoot(node.object)
      : node.type === "CallExpression"`,
    replace: '    : node.type === "CallExpression"',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to an it.effect.prop arbitrary",
    },
  },
  {
    id: "a describe level ignores its callee",
    file: "scripts/split-proof.ts",
    find: "const level = shapeOf([value.callee, value.arguments.filter((arg) => !isFunction(arg))]);",
    replace: "const level = shapeOf(value.arguments.filter((arg) => !isFunction(arg)));",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to a describe.each table",
    },
  },
  {
    id: "describe blocks add no level",
    file: "scripts/split-proof.ts",
    find: 'if (root === "describe") {',
    replace: 'if (root === "describes") {',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "duplicate tests collapse into one",
    file: "scripts/split-proof.ts",
    find: "groups.set(test.name, [...(groups.get(test.name) ?? []), test]);",
    replace: "groups.set(test.name, [test]);",
    catcher: { test: "scripts/split-proof.test.ts", title: "counts identical tests one by one" },
  },
  {
    id: "a test in another file counts as unchanged",
    file: "scripts/split-proof.ts",
    find: "(test, other) => other.shape === test.shape && other.file === test.file,",
    replace: "(test, other) => other.shape === test.shape,",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "a moved test reads as changed",
    file: "scripts/split-proof.ts",
    find: "const moved = pair(same.rest, right, (test, other) => other.shape === test.shape);",
    replace: "const moved = pair(same.rest, right, () => false);",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
  {
    id: "a removed test reads as added",
    file: "scripts/split-proof.ts",
    find: '? { kind: "removed", name, file: test.file }',
    replace: '? { kind: "added", name, file: test.file }',
    catcher: { test: "scripts/split-proof.test.ts", title: "reports a removed test as removed" },
  },
  {
    id: "a removal exits 0",
    file: "scripts/split-proof.ts",
    find: 'change.kind === "changed" || change.kind === "removed"',
    replace: 'change.kind === "changed"',
    catcher: { test: "scripts/split-proof.test.ts", title: "reports a removed test as removed" },
  },
  {
    id: "a change exits 0",
    file: "scripts/split-proof.ts",
    find: 'change.kind === "changed" || change.kind === "removed"',
    replace: 'change.kind === "removed"',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test whose body changed as changed",
    },
  },
  {
    id: "files that are not tests count",
    file: "scripts/split-proof.ts",
    find: "files.filter((file) => testFile.test(file.path)).flatMap(testsIn)",
    replace: "files.flatMap(testsIn)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title:
        "reports a test moved to another file as moved, even reformatted, and reads only test files",
    },
  },
];
