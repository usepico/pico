export default [
  {
    id: "tier rules: medium listing",
    file: "scripts/check-test-tiers.ts",
    find: "if (spawn !== undefined && !medium.has(test)) {",
    replace: "if (spawn !== undefined && false) {",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows relative imports into helpers under a test/ dir and into repo modules",
    },
  },
  {
    id: "tier rules: large naming",
    file: "scripts/check-test-tiers.ts",
    find: "if (browser !== undefined && !largeFile.test(test)) {",
    replace: "if (browser !== undefined && false) {",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that imports the browser plugin and is not named .large.test.ts",
    },
  },
  {
    id: "tier rules: Playwright and Puppeteer imports",
    file: "scripts/process-starts.ts",
    find: "/^(?:@playwright\\/test|playwright(?:-core)?|puppeteer(?:-core)?|electron)(?:\\/|$)/u,",
    replace: "/^(?:playwright(?:-core)?|electron)$/u,",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title:
        "fails a test that drives a browser through @playwright/test and is not named .large.test.ts",
    },
  },
  {
    id: "real-time ban: Effect runners",
    file: "scripts/real-clock.ts",
    find: '"runPromise",',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that uses Effect.runPromise and Effect.sleep",
    },
  },
  {
    id: "real-time ban: a runner needs a wait",
    file: "scripts/real-clock.ts",
    find: "const wait = firstSignal(sources, (source) => effectUse(source).wait);",
    replace:
      "const wait = firstSignal(sources, (source) => effectUse(source).wait ?? effectUse(source).runner);",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that runs an Effect whose helper under a test/ dir sleeps",
    },
  },
  {
    id: "real-time ban: Effect.sleep counts as a wait",
    file: "scripts/real-clock.ts",
    find: '"delay", "sleep", "timeout"',
    replace: '"delay", "timeout"',
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that uses Effect.runPromise and Effect.sleep",
    },
  },
  {
    id: "real-time ban: Schedule.spaced counts as a wait",
    file: "scripts/real-clock.ts",
    find: '"spaced",',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that uses Effect.runPromise and Schedule.spaced",
    },
  },
  {
    id: "real-time ban: a wait in an it.effect body runs on TestClock",
    file: "scripts/real-clock.ts",
    find: "if (onTestClock(path)) return false;",
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "pairs a runner only with a wait outside the it.effect bodies, which run on TestClock",
    },
  },
  {
    id: "real-time ban: a layer block's it parameter",
    file: "scripts/real-clock.ts",
    find: '|| root === "it"',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "pairs a runner only with a wait outside the it.effect bodies, which run on TestClock",
    },
  },
  {
    id: "real-time ban: a runner inside it.effect still runs on the real clock",
    file: "scripts/real-clock.ts",
    find: 'if (runnerNames.has(path.at(-1) ?? "")) return true;',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that uses E.runFork and E.sleep",
    },
  },
  {
    id: "real-time ban: named imports count where they are used",
    file: "scripts/real-clock.ts",
    find: 'if (module !== "@effect/vitest") named.set(local, { module, name: imported });',
    replace: 'if (module !== "@effect/vitest") void local;',
    catcher: {
      test: "scripts/real-clock.test.ts",
      title:
        "fails a small test that uses runPromiseExit from effect/Effect and sleep from effect/Effect",
    },
  },
  {
    id: "real-time ban: a type parameter named like a wait counts as a wait",
    file: "scripts/real-clock.ts",
    find: '  "TSTypeParameter",\n',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "real-time words in strings, comments and type names",
    },
  },
  {
    id: "real-time ban: a mapped type's key named like a wait counts as a wait",
    file: "scripts/real-clock.ts",
    find: '  "TSMappedType",\n',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "real-time words in strings, comments and type names",
    },
  },
  {
    id: "real-time ban: an interface that extends a wait's name counts as a wait",
    file: "scripts/real-clock.ts",
    find: '  "TSInterfaceHeritage",\n',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "real-time words in strings, comments and type names",
    },
  },
  {
    id: "real-time ban: a class that implements a wait's name counts as a wait",
    file: "scripts/real-clock.ts",
    find: '  "TSClassImplements",\n',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "real-time words in strings, comments and type names",
    },
  },
  {
    id: "declaration: a medium test may belong to two components",
    file: "scripts/test-declaration.ts",
    find: "if (components.length > 1)",
    replace: "if (components.length > 2)",
    catcher: {
      test: "scripts/test-declaration.test.ts",
      title:
        "fails a declaration that names a missing or large test, selects one from two components",
    },
  },
  {
    id: "declaration problems go unreported",
    file: "scripts/check-test-tiers.ts",
    find: "const problems = [...declared];",
    replace: "const problems: string[] = [];",
    catcher: {
      test: "scripts/test-declaration.test.ts",
      title:
        "fails a declaration that names a missing or large test, selects one from two components",
    },
  },
  {
    id: "tier rules: repo modules a test loads",
    file: "scripts/check-test-tiers.ts",
    find: "const reached = [...sources, ...reach.sources];",
    replace: "const reached = sources;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows relative imports into helpers under a test/ dir and into repo modules",
    },
  },
  {
    id: "tier rules: a repo module's own imports",
    file: "scripts/check-test-tiers.ts",
    find: "visit(next);",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a repo module's imports to the module that starts a process or a browser",
    },
  },
  {
    id: "tier rules: a test's own code keeps every import",
    file: "scripts/check-test-tiers.ts",
    find: 'const source = read(path, "test");',
    replace: 'const source = read(path, "module");',
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails an unregistered test that imports node:child_process",
    },
  },
  {
    id: "tier rules: a launch reads the text of its arguments",
    file: "scripts/process-starts.ts",
    find: "const first = callText(source.codeWithLiterals, open);",
    replace: "const first = callText(source.code, open);",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through Bun.spawn, registered as medium or not",
    },
  },
  {
    id: "tier rules: a firefox launch is only a process start",
    file: "scripts/process-starts.ts",
    find: "|firefox|",
    replace: "|",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through a plain firefox command",
    },
  },
  {
    id: "tier rules: a Safari launch is only a process start",
    file: "scripts/process-starts.ts",
    find: "|safari|",
    replace: "|",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through Safari opened by name",
    },
  },
  {
    id: "tier rules: chromium in a cache path or a Windows name is only a process start",
    file: "scripts/process-starts.ts",
    find: "|chromium|",
    replace: "|chromium(?![\\w/.-])|",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through Playwright's",
    },
  },
  {
    id: "tier rules: JSON reads as code",
    file: "scripts/check-test-tiers.ts",
    find: "inRepo(path) && codeFile.test(path) ? path : undefined",
    replace: "inRepo(path) ? path : undefined",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reads only code, not the JSON",
    },
  },
  {
    id: "tier rules: a start in a reached module names no layout fix",
    file: "scripts/check-test-tiers.ts",
    find: '  own.has(signal.where)\n    ? ""',
    replace: '  true\n    ? ""',
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows relative imports into helpers under a test/ dir and into repo modules",
    },
  },
  {
    id: "tier rules: a start in a test/ helper names the layout fix",
    file: "scripts/check-test-tiers.ts",
    find: '  own.has(signal.where)\n    ? ""',
    replace: '  false\n    ? ""',
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows relative imports into helpers under a test/ dir and into repo modules",
    },
  },
  {
    id: "tier rules: a browser module's layout fix says process",
    file: "scripts/check-test-tiers.ts",
    find: 'moveOut(own, browser, "browser")',
    replace: 'moveOut(own, browser, "process")',
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a repo module's imports to the module that starts a process or a browser",
    },
  },
];
