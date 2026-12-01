export default [
  {
    id: "a test's body does not count",
    file: "scripts/split-proof.ts",
    find: "shape: shapeOf([...at.shapes, node]),",
    replace: "shape: shapeOf([...at.shapes, node.arguments[0]]),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test whose body changed as changed",
    },
  },
  {
    id: "positions count as a change",
    file: "scripts/split-proof.ts",
    find: '"start", "end", "loc", ',
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test moved to another file as moved, even reformatted",
    },
  },
  {
    id: "raw spellings count as a change",
    file: "scripts/split-proof.ts",
    find: '"range", "extra", ',
    replace: '"range", ',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test moved to another file as moved, even reformatted",
    },
  },
  {
    id: "trailing comments count as a change",
    file: "scripts/split-proof.ts",
    find: '"extra", "trailingComments"]',
    replace: '"extra"]',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test moved to another file as moved, even reformatted",
    },
  },
  {
    id: "plain comments count as a change",
    file: "scripts/split-proof.ts",
    find: "const kept = comments.flatMap(({ value }) => directive.exec(value)?.[1] ?? []);",
    replace: "const kept = comments.map(({ value }) => value);",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a reworded plain comment in a test's body as unchanged",
    },
  },
  {
    id: "a directive's words count as a change",
    file: "scripts/split-proof.ts",
    find: "directive.exec(value)?.[1]",
    replace: "directive.exec(value)?.input",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a reworded directive in a test's body as unchanged",
    },
  },
  {
    id: "directive comments do not count",
    file: "scripts/split-proof.ts",
    find: `      : commented.has(key) && Array.isArray(child)
        ? directivesIn(child)`,
    replace: `      : commented.has(key)
        ? undefined`,
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads @ts-expect-error becoming @ts-ignore in a test's body as changed",
    },
  },
  {
    id: "a test call must start at it",
    file: "scripts/split-proof.ts",
    find: 'root === "it" || root === "test"',
    replace: 'root === "it"',
    catcher: { test: "scripts/split-proof.test.ts", title: "sees a change to a skip" },
  },
  {
    id: "a call in the chain hides its root",
    file: "scripts/split-proof.ts",
    find: `      : node.type === "CallExpression"
        ? chainRoot(node.callee)
`,
    replace: "",
    catcher: { test: "scripts/split-proof.test.ts", title: "sees a change to an it.each table" },
  },
  {
    id: "a member in the chain hides its root",
    file: "scripts/split-proof.ts",
    find: `    : node.type === "MemberExpression"
      ? chainRoot(node.object)
`,
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to an it.effect.prop arbitrary",
    },
  },
  {
    id: "a tagged template hides its root",
    file: "scripts/split-proof.ts",
    find: `        : node.type === "TaggedTemplateExpression"
          ? chainRoot(node.tag)
`,
    replace: "",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to an it.each tagged table",
    },
  },
  {
    id: "a describe level ignores its callee",
    file: "scripts/split-proof.ts",
    find: "shapeOf([node.callee, node.arguments.filter((arg) => !isFunction(arg))]),",
    replace: "shapeOf(node.arguments.filter((arg) => !isFunction(arg))),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to a describe.each table",
    },
  },
  {
    id: "describe blocks add no level",
    file: "scripts/split-proof.ts",
    find: 'if (root === "describe") return',
    replace: 'if (root === "describes") return',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a change to a describe.each tagged table",
    },
  },
  {
    id: "a call is never a test by its shape",
    file: "scripts/split-proof.ts",
    find: "if (atLevel && isTitle(node.arguments[0]) && node.arguments.length >= 2) {",
    replace: "if (false) {",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees the tests a wrapper with another name registers",
    },
  },
  {
    id: "only module statements are a test level",
    file: "scripts/split-proof.ts",
    find: "? arg.body.body.flatMap((statement) => level(statement, at))",
    replace: "? arg.body.body.flatMap((statement) => visit(statement, at))",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees the tests a wrapper with another name registers",
    },
  },
  {
    id: "no statement is a test level",
    file: "scripts/split-proof.ts",
    find: "? call(statement.expression, at, true)",
    replace: "? call(statement.expression, at, false)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees the tests a wrapper with another name registers",
    },
  },
  {
    id: "a wrapper whose function registers tests is one test",
    file: "scripts/split-proof.ts",
    find: "return found.some(({ named }) => named) ? found : [test(node, at, false)];",
    replace: "return [test(node, at, false)];",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a wrapper whose function registers tests as a describe level",
    },
  },
  {
    id: "a wrapper whose function holds any call is a describe level",
    file: "scripts/split-proof.ts",
    find: "found.some(({ named }) => named)",
    replace: "found.length > 0",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a wrapper whose function holds no it or test call as one test",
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
      title: "reports a test moved to another file as moved, even reformatted",
    },
  },
  {
    id: "a moved test reads as changed",
    file: "scripts/split-proof.ts",
    find: "const moved = pair(same.rest, right, (test, other) => other.shape === test.shape);",
    replace: "const moved = pair(same.rest, right, () => false);",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test moved to another file as moved, even reformatted",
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
      title: "reports a test moved to another file as moved, even reformatted",
    },
  },
];
