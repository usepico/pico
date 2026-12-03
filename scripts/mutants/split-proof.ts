export default [
  {
    id: "a test's body does not count",
    file: "scripts/split-proof.ts",
    find: "shapes: [shapeOf(node)], named }],",
    replace: "shapes: [shapeOf(node.arguments[0])], named }],",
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
  {
    id: "a bigint literal in a test stops the proof",
    file: "scripts/split-proof.ts",
    find: '        : typeof child === "bigint"\n          ? `${child}n`\n          : child,',
    replace: "        : child,",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reports a test whose body changed as changed",
    },
  },
];
