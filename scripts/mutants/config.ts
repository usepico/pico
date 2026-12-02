export default [
  {
    id: "mocking ban",
    file: ".oxlintrc.json",
    find: '"property": "spyOn",',
    replace: '"property": "spyOnRemoved",',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans module mocks, spies and assertions that a function was called in tests and their test/ helpers, under any name for vi, and leaves other code alone",
    },
  },
  {
    id: "barrel ban",
    file: ".oxlintrc.json",
    find: '"regex": "^effect/[a-z][a-z-]*$"',
    replace: '"regex": "^effect/removed$"',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans the effect barrel and area barrels, imported or required, and passes one namespace per module",
    },
  },
  {
    id: "typecheck diagnostics",
    file: "tsconfig.base.json",
    find: '"globalDate": "error"',
    replace: '"globalDate": "off"',
    catcher: {
      test: "scripts/typecheck-rules.test.ts",
      title:
        "fails Node built-ins, console, Date, timers, fetch and JSON in Effect, and lets scripts/ use Node built-ins and console",
    },
  },
  {
    id: "barrel ban: require",
    file: ".oxlintrc.json",
    find: '"typescript/no-require-imports": "error",',
    replace: '"typescript/no-require-imports": "off",',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans the effect barrel and area barrels, imported or required, and passes one namespace per module",
    },
  },
  {
    id: "typecheck: .tsx files",
    file: "tsconfig.json",
    find: '"include": ["**/*.ts", "**/*.tsx"]',
    replace: '"include": ["**/*.ts"]',
    catcher: { test: "scripts/typecheck-rules.test.ts", title: "typechecks .tsx files" },
  },
  {
    id: "vitest: .test.tsx files",
    file: "vitest.config.ts",
    find: 'include: ["**/*.test.{ts,tsx}"]',
    replace: 'include: ["**/*.test.ts"]',
    catcher: {
      test: "scripts/test-tiers.test.ts",
      title: "collects .test.ts and .test.tsx files and leaves .large.test files out",
    },
  },
  {
    id: "mocking ban: any name for vi",
    file: ".oxlintrc.json",
    find: '"property": "mock",',
    replace: `"object": "vi",
            "property": "mock",`,
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans module mocks, spies and assertions that a function was called in tests and their test/ helpers, under any name for vi, and leaves other code alone",
    },
  },
  {
    id: "mocking ban: tests only",
    file: ".oxlintrc.json",
    find: '"files": ["**/*.test.ts", "**/*.test.tsx", "**/test/**"],',
    replace: '"files": ["**"],',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans module mocks, spies and assertions that a function was called in tests and their test/ helpers, under any name for vi, and leaves other code alone",
    },
  },
  {
    id: "mocking ban: test/ helpers",
    file: ".oxlintrc.json",
    find: '"files": ["**/*.test.ts", "**/*.test.tsx", "**/test/**"],',
    replace: '"files": ["**/*.test.ts", "**/*.test.tsx"],',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title:
        "bans module mocks, spies and assertions that a function was called in tests and their test/ helpers, under any name for vi, and leaves other code alone",
    },
  },
  {
    id: "declaration: collection check selected by .tsx tests and bun.lock",
    file: ".shipyard/tests.toml",
    find: '"package.json", "bun.lock", "vitest.config.ts", "**/*.test.{ts,tsx}"',
    replace: '"package.json", "vitest.config.ts", "**/*.test.ts"',
    catcher: {
      test: "scripts/test-tiers.test.ts",
      title: "selects the collection check on any change to what vitest collects",
    },
  },
  {
    id: "runtime import cycles pass",
    file: ".oxlintrc.json",
    find: `"import/no-cycle": [
      "error",`,
    replace: `"import/no-cycle": [
      "off",`,
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title: "fails an import cycle at run time and passes one made only of type imports",
    },
  },
  {
    id: "type-only import cycles fail",
    file: ".oxlintrc.json",
    find: '"ignoreTypes": true',
    replace: '"ignoreTypes": false',
    catcher: {
      test: "scripts/oxlint-rules.test.ts",
      title: "fails an import cycle at run time and passes one made only of type imports",
    },
  },
  {
    id: "lint: stops at the first failing check",
    file: "package.json",
    find: '"bun run --sequential --no-exit-on-error lint:oxlint',
    replace: '"bun run --sequential lint:oxlint',
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "fails naming a failing check, and still runs the checks after it",
    },
  },
  {
    id: "lint: passes when a check fails",
    file: "package.json",
    find: 'lint:layout lint:mutants",',
    replace: 'lint:layout lint:mutants || true",',
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "fails naming a failing check, and still runs the checks after it",
    },
  },
  {
    id: "lint: names no failed check",
    file: "package.json",
    find: '"bun run --sequential --no-exit-on-error lint:oxlint lint:deps lint:tiers lint:layout lint:mutants"',
    replace:
      '"s=0; for check in lint:oxlint lint:deps lint:tiers lint:layout lint:mutants; do bun run --silent $check || s=1; done; exit $s"',
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "runs and names each of two failing checks in different positions",
    },
  },
  {
    id: "lint: fails when every check passes",
    file: "package.json",
    find: 'lint:layout lint:mutants",',
    replace: 'lint:layout lint:mutants && false",',
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "runs every lint: check in order and passes when none fails",
    },
  },
  {
    id: "lint: skips a check",
    file: "package.json",
    find: "lint:deps lint:tiers lint:layout",
    replace: "lint:deps lint:layout",
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "runs every lint: check in order and passes when none fails",
    },
  },
  {
    id: "lint: runs the checks out of order",
    file: "package.json",
    find: "lint:oxlint lint:deps",
    replace: "lint:deps lint:oxlint",
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "runs every lint: check in order and passes when none fails",
    },
  },
  {
    id: "lint: a check runs nothing",
    file: "package.json",
    find: '"lint:deps": "bun scripts/check-deps.ts"',
    replace: '"lint:deps": "true"',
    catcher: {
      test: "scripts/lint-script.test.ts",
      title: "runs every lint: check in order and passes when none fails",
    },
  },
];
