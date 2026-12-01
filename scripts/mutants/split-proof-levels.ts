export default [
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
    find: "[node.callee, node.arguments.map((arg) =>",
    replace: "[node.arguments.map((arg) =>",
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
    find: `        isFunction(arg)
          ? body(arg.body.type === "BlockStatement" ? arg.body.body : [arg.body], false)
          : visit(arg),`,
    replace: "        visit(arg),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees the tests a wrapper with another name registers",
    },
  },
  {
    id: "no statement is a test level",
    file: "scripts/split-proof.ts",
    find: "? call(expression, true)",
    replace: "? call(expression, false)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees the tests a wrapper with another name registers",
    },
  },
  {
    id: "a wrapper whose function registers tests is one test",
    file: "scripts/split-proof.ts",
    find: 'return parts.some(({ named }) => named) ? { role: "level", parts } : test(node, false);',
    replace: "return test(node, false);",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a wrapper whose function registers tests as a describe level",
    },
  },
  {
    id: "a wrapper whose function holds any call is a describe level",
    file: "scripts/split-proof.ts",
    find: "parts.some(({ named }) => named)",
    replace: "parts.length > 0",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a wrapper whose function holds no it or test call as one test",
    },
  },
  {
    id: "a concise callback is no describe body",
    file: "scripts/split-proof.ts",
    find: `        isFunction(arg)
          ? body(`,
    replace: `        isFunction(arg) && arg.body.type === "BlockStatement"
          ? body(`,
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "sees a test a concise describe callback registers",
    },
  },
  {
    id: "a describe callback's parameters do not count",
    file: "scripts/split-proof.ts",
    find: "(isFunction(arg) ? { ...arg, body: hole } : arg)",
    replace: "(isFunction(arg) ? hole : arg)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a test whose describe callback lost its parameter as changed",
    },
  },
  {
    id: "a level's setup does not count",
    file: "scripts/split-proof.ts",
    find: `      [],
      setup,
`,
    replace: `      [],
      [],
`,
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a removed beforeEach in a describe block as a change to its tests",
    },
  },
  {
    id: "a wrapper's own statements do not count",
    file: "scripts/split-proof.ts",
    find: `      [],
      setup,
`,
    replace: `      [],
      setup.filter((item) => item.type.endsWith("Declaration")),
`,
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a change to a wrapper's own statements as a change to the tests it registers",
    },
  },
  {
    id: "a declaration in a describe block is no setup",
    file: "scripts/split-proof.ts",
    find: '(item.type.endsWith("Declaration") ? !module :',
    replace: '(item.type.endsWith("Declaration") ? false :',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a changed declaration in a describe block as a change to its tests",
    },
  },
  {
    id: "a module-level declaration is setup",
    file: "scripts/split-proof.ts",
    find: '(item.type.endsWith("Declaration") ? !module :',
    replace: '(item.type.endsWith("Declaration") ? true :',
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a module-level hook as part of each test in its file",
    },
  },
  {
    id: "a statement that registers tests is setup",
    file: "scripts/split-proof.ts",
    find: "? !module : parts.length === 0)",
    replace: "? !module : true)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a module-level hook as part of each test in its file",
    },
  },
  {
    id: "a module-level hook is no setup",
    file: "scripts/split-proof.ts",
    find: "? !module : parts.length === 0)",
    replace: "? !module : !module && parts.length === 0)",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a module-level hook as part of each test in its file",
    },
  },
  {
    id: "the nodes around a test do not count",
    file: "scripts/split-proof.ts",
    find: ": within([], { ...node, [key]: hole }, visit(child)),",
    replace: ": visit(child),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a test under a condition that changed as changed",
    },
  },
  {
    id: "the statements beside a test do not count",
    file: "scripts/split-proof.ts",
    find: "within([], { ...node, [key]: child.with(index, hole) }, visit(item)),",
    replace: "visit(item),",
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a test left without a statement beside it as changed",
    },
  },
  {
    id: "the path from a level to a test does not count",
    file: "scripts/split-proof.ts",
    find: "within([], { ...node, [key]: child.with(index, hole) }, visit(item)),",
    replace: "visit(item),",
    also: [
      { find: ": within([], { ...node, [key]: hole }, visit(child)),", replace: ": visit(child)," },
    ],
    catcher: {
      test: "scripts/split-proof.test.ts",
      title: "reads a test moved into a function that never runs as changed",
    },
  },
];
