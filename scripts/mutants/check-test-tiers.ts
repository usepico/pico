export default [
  {
    id: "tier rules: medium listing",
    file: "scripts/check-test-tiers.ts",
    find: "if (spawn !== undefined && !medium.has(test)) {",
    replace: "if (spawn !== undefined && false) {",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows relative imports into helpers under a test/ dir, but not into src",
    },
  },
  {
    id: "tier rules: large naming",
    file: "scripts/check-test-tiers.ts",
    find: "if (browser !== undefined && !largeFile.test(test)) {",
    replace: "if (browser !== undefined && false) {",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a test that imports the browser plugin and is not named .large.test.ts",
    },
  },
  {
    id: "real-time ban",
    file: "scripts/check-test-tiers.ts",
    find: 'setTimeout: "__tiers_setTimeout__",',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that uses setTimeout",
    },
  },
  {
    id: "tier rules: Playwright and Puppeteer imports",
    file: "scripts/check-test-tiers.ts",
    find: "/^(?:@playwright\\/test|playwright(?:-core)?|puppeteer(?:-core)?|electron)(?:\\/|$)/u,",
    replace: "/^(?:playwright(?:-core)?|electron)$/u,",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title:
        "fails a test that drives a browser through @playwright/test and is not named .large.test.ts",
    },
  },
  {
    id: "real-time ban: Effect runners",
    file: "scripts/check-test-tiers.ts",
    find: '"runPromise",',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that uses Effect.runPromise and Effect.sleep",
    },
  },
  {
    id: "real-time ban: a runner needs a wait",
    file: "scripts/check-test-tiers.ts",
    find: "const wait = firstSignal(sources, (source) => effectUse(source).wait);",
    replace:
      "const wait = firstSignal(sources, (source) => effectUse(source).wait ?? effectUse(source).runner);",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that runs an Effect whose helper under a test/ dir sleeps",
    },
  },
  {
    id: "real-time ban: Effect.sleep counts as a wait",
    file: "scripts/check-test-tiers.ts",
    find: '"delay", "sleep", "timeout"',
    replace: '"delay", "timeout"',
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that uses Effect.runPromise and Effect.sleep",
    },
  },
  {
    id: "real-time ban: Schedule.spaced counts as a wait",
    file: "scripts/check-test-tiers.ts",
    find: '"spaced",',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that uses Effect.runPromise and Schedule.spaced",
    },
  },
  {
    id: "real-time ban: a wait in an it.effect body runs on TestClock",
    file: "scripts/check-test-tiers.ts",
    find: "if (onTestClock(path)) return false;",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "pairs a runner only with a wait outside the it.effect bodies, which run on TestClock",
    },
  },
  {
    id: "real-time ban: a layer block's it parameter",
    file: "scripts/check-test-tiers.ts",
    find: '|| root === "it"',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "pairs a runner only with a wait outside the it.effect bodies, which run on TestClock",
    },
  },
  {
    id: "real-time ban: a runner inside it.effect still runs on the real clock",
    file: "scripts/check-test-tiers.ts",
    find: 'if (runnerNames.has(path.at(-1) ?? "")) return true;',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "fails a small test that uses E.runFork and E.sleep",
    },
  },
  {
    id: "real-time ban: named imports count where they are used",
    file: "scripts/check-test-tiers.ts",
    find: 'if (module !== "@effect/vitest") named.set(local, { module, name: imported });',
    replace: 'if (module !== "@effect/vitest") void local;',
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title:
        "fails a small test that uses runPromiseExit from effect/Effect and sleep from effect/Effect",
    },
  },
];
