export default [
  {
    id: "layer table: kernel imports plugin-api",
    file: "scripts/check-deps.ts",
    find: 'kernel: { dir: "packages/kernel", name: "@pico/kernel", imports: ["kernel-api"] }',
    replace:
      'kernel: { dir: "packages/kernel", name: "@pico/kernel", imports: ["kernel-api", "plugin-api"] }',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "passes kernel importing kernel-api and effect, and fails it importing any other pico package",
    },
  },
  {
    id: "layer table: kernel-api imports plugin-api",
    file: "scripts/check-deps.ts",
    find: '"kernel-api": { dir: "packages/kernel-api", name: "@pico/kernel-api", imports: [] }',
    replace:
      '"kernel-api": { dir: "packages/kernel-api", name: "@pico/kernel-api", imports: ["plugin-api"] }',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "fails kernel-api importing any other pico package",
    },
  },
  {
    id: "layer table",
    file: "scripts/check-deps.ts",
    find: '"plugin-api": { dir: "packages/plugin-api", name: "@pico/plugin-api", imports: [] }',
    replace:
      '"plugin-api": { dir: "packages/plugin-api", name: "@pico/plugin-api", imports: ["core"] }',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "names the file, the import and the rule when plugin-api imports core",
    },
  },
  {
    id: "test-import rule",
    file: "scripts/test-import-rules.ts",
    find: "if (own !== undefined && packages.publishedBy(own.root).files.has(resolved)) return undefined;",
    replace: "return undefined;",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails a test that imports a file its package does not export",
    },
  },
  {
    id: "layer table: require calls",
    file: "scripts/module-reaches.ts",
    find: "if (isLoader(node.callee) && node.arguments[0] !== undefined)",
    replace: "if (false && node.arguments[0] !== undefined)",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "counts type-only imports, re-exports, dynamic imports, import types and loader calls",
    },
  },
  {
    id: "layer table: package dir in no layer",
    file: "scripts/check-deps.ts",
    find: "if (own === undefined && top !== undefined && layerRoots.has(top)) {",
    replace: "if (false) {",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "fails a source file in a directory under packages/, plugins/ or apps/ that no layer owns",
    },
  },
  {
    id: "test-import rule: testing entry in any layer",
    file: "scripts/check-deps.ts",
    find: "own !== undefined && !(testCode && reach.specifier === testingEntry)",
    replace: "own !== undefined",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "lets an app's test import @pico/plugin-api/testing, which the app's code may not",
    },
  },
  {
    id: "test-import rule: conditional exports",
    file: "scripts/package-exports.ts",
    find: ": Object.values(target).flatMap(targetFiles);",
    replace: ": [];",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "reads exports entries that hold conditions or fallbacks",
    },
  },
  {
    id: 'layer table: computed module["require"]',
    file: "scripts/module-reaches.ts",
    find: "? staticString(callee.property)",
    replace: "? undefined",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "counts type-only imports, re-exports, dynamic imports, import types and loader calls",
    },
  },
  {
    id: "layer table: file directly in a layer root",
    file: "scripts/check-deps.ts",
    find: "rest.length === 1",
    replace: "false",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "fails a source file directly in packages/, plugins/ or apps/, outside any package directory",
    },
  },
  {
    id: "test-import rule: self-import by package.json name",
    file: "scripts/check-deps.ts",
    find: "own !== undefined && publishedBy(own.root).name === name ? own : packageOfName(name)",
    replace: "packageOfName(name)",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title:
        "lets a package import itself by its package.json name, and still fails another app importing it",
    },
  },
  {
    id: "the rule before helpers: a test imports no helper",
    file: "scripts/test-import-rules.ts",
    find: `  if (isHelper(resolved, own)) return undefined;
`,
    replace: "",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "lets a test import its own package's helpers",
    },
  },
  {
    id: "a test may import any file of its own package",
    file: "scripts/test-import-rules.ts",
    find: `  if (isHelper(resolved, own)) return undefined;
`,
    replace: `  if (own !== undefined && inside(resolved, own.root)) return undefined;
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "still fails a test that imports a src file its package does not export",
    },
  },
  {
    id: "a helper is not test code",
    file: "scripts/check-deps.ts",
    find: `    const testCode = isTest || helper;
`,
    replace: `    const testCode = isTest;
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails a helper that imports a src file its package does not export",
    },
  },
  {
    id: "package code may import a helper",
    file: "scripts/test-import-rules.ts",
    find: "  if (underTest(resolved, target))\n",
    replace: "  if (false)\n",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails package code that imports a helper",
    },
  },
  {
    id: "a test may import any package's helper",
    file: "scripts/test-import-rules.ts",
    find: `  if (isHelper(resolved, own)) return undefined;
`,
    replace: `  if (isHelper(resolved, packages.packageOfPath(resolved))) return undefined;
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails a test that imports another package's helper",
    },
  },
  {
    id: "exports may hold a helper",
    file: "scripts/test-import-rules.ts",
    find: `    if (underTest(target, own))
`,
    replace: `    if (false)
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails a helper that its package exports",
    },
  },
  {
    id: "the exports check goes back to helpers only",
    file: "scripts/test-import-rules.ts",
    find: `    if (underTest(target, own))
`,
    replace: `    if (isHelper(target, own))
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails every exports target under its package's test/, a helper or not",
    },
  },
  {
    id: "helper classification ignores the extension",
    file: "scripts/test-import-rules.ts",
    find: `  underTest(path, pkg) && sourceFile.test(path) && !testFile.test(path);
`,
    replace: `  underTest(path, pkg) && !testFile.test(path);
`,
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails a test that imports a JavaScript file under its package's test/",
    },
  },
  {
    id: "package code may import a file under test/ that is not a helper",
    file: "scripts/test-import-rules.ts",
    find: "  if (underTest(resolved, target))\n",
    replace: "  if (isHelper(resolved, target))\n",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails package code that imports any file under a package's test/",
    },
  },
  {
    id: "package code may import @pico/plugin-api/testing",
    file: "scripts/test-import-rules.ts",
    find: "if (specifier === testingEntry)\n",
    replace: "if (false)\n",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails package code, plugin-api's own included, that imports @pico/plugin-api/testing",
    },
  },
  {
    id: "a testing import the layer table forbids is reported twice",
    file: "scripts/check-deps.ts",
    find: "reach.specifier === testingEntry && layerWhy !== undefined",
    replace: "false",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "lets an app's test import @pico/plugin-api/testing, which the app's code may not",
    },
  },
  {
    id: "test-import rule: scripts' own code goes unchecked",
    file: "scripts/check-deps.ts",
    find: "    for (const reach of reaches(",
    replace: "    if (own === undefined && !isTest) continue;\n    for (const reach of reaches(",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails production code anywhere that reaches the testing entry",
    },
  },
  {
    id: "test-import rule: package code may import a file under src/testing/",
    file: "scripts/test-import-rules.ts",
    find: "inside(resolved, testingDir(target)) &&",
    replace: "false &&",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails production code anywhere that reaches the testing entry",
    },
  },
  {
    id: "test-import rule: files under src/testing/ may not import each other",
    file: "scripts/test-import-rules.ts",
    find: "!inside(file, testingDir(target))",
    replace: "true",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails production code anywhere that reaches the testing entry",
    },
  },
  {
    id: "test-import rule: an exports entry's target goes unchecked",
    file: "scripts/test-import-rules.ts",
    find: "return packages.publishedBy(named.root).entries.get(`.${specifier.slice(name.length)}`) ?? [];",
    replace: "return [];",
    catcher: {
      test: "scripts/test-import-rules.test.ts",
      title: "fails production code that reaches src/testing/ through another exports entry",
    },
  },
  {
    id: "layer table: import types go unread",
    file: "scripts/module-reaches.ts",
    find: "reach(node, node.source.value, true);",
    replace: "reach(node, undefined, true);",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "counts type-only imports, re-exports, dynamic imports, import types and loader calls",
    },
  },
  {
    id: "layer table: plugin code imports kernel",
    file: "scripts/check-deps.ts",
    find: "!(testCode && testImports.includes(target.layer))",
    replace: "!testImports.includes(target.layer)",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "passes a plugin's tests and test helpers importing @pico/kernel, which the plugin's code may not",
    },
  },
  {
    id: "layer table: plugin tests may not import kernel",
    file: "scripts/check-deps.ts",
    find: 'testImports: ["kernel"]',
    replace: "testImports: []",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "passes a plugin's tests and test helpers importing @pico/kernel, which the plugin's code may not",
    },
  },
  {
    id: "layer table: sqlite imports plugin-api",
    file: "scripts/check-deps.ts",
    find: 'sqlite: { dir: "packages/sqlite", name: "@pico/sqlite", imports: [] }',
    replace: 'sqlite: { dir: "packages/sqlite", name: "@pico/sqlite", imports: ["plugin-api"] }',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "fails sqlite importing any pico package, plugin-api and kernel-api among them",
    },
  },
  {
    id: "layer table: plugins may not import kernel-api",
    file: "scripts/check-deps.ts",
    find: 'imports: ["kernel-api", "plugin-api", "sqlite", "plugin"]',
    replace: 'imports: ["plugin-api", "sqlite", "plugin"]',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "passes every import direction AGENTS.md allows",
    },
  },
];
