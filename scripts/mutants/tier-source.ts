export default [
  {
    id: "real-time ban",
    file: "scripts/tier-source.ts",
    find: 'setTimeout: "__tiers_setTimeout__",',
    replace: "",
    catcher: {
      test: "scripts/real-clock.test.ts",
      title: "fails a small test that uses setTimeout",
    },
  },
  {
    id: "tier rules: import.meta.main code does not run in a test",
    file: "scripts/tier-source.ts",
    find: 'define: { ...globalMarkers, "import.meta.main": "false" },',
    replace: "define: globalMarkers,",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "skips a reached module's import.meta.main block and the imports only that block uses",
    },
  },
  {
    id: "tier rules: unused imports do not count",
    file: "scripts/tier-source.ts",
    find: "trimUnusedImports: true,",
    replace: "trimUnusedImports: false,",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "skips a reached module's import.meta.main block and the imports only that block uses",
    },
  },
  {
    id: "tier rules: imports only dead code used do not count",
    file: "scripts/tier-source.ts",
    find: "!onlyBare(specifier) || written.has(specifier)",
    replace: "true",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "skips a reached module's import.meta.main block and the imports only that block uses",
    },
  },
  {
    id: "tier rules: string text is not code",
    file: "scripts/tier-source.ts",
    find: "blank(start + 1, end - 1);",
    replace: "void end;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title:
        "counts only code in a reached module, not names in strings, templates, regexes or comments",
    },
  },
  {
    id: "tier rules: template text is not code",
    file: "scripts/tier-source.ts",
    find: "blank(start, end);",
    replace: "void end;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title:
        "counts only code in a reached module, not names in strings, templates, regexes or comments",
    },
  },
  {
    id: "tier rules: regex text is not code",
    file: "scripts/tier-source.ts",
    find: "blank(start + 1, start + 1 + node.pattern.length);",
    replace: "void end;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title:
        "counts only code in a reached module, not names in strings, templates, regexes or comments",
    },
  },
  {
    id: "tier rules: import specifiers stay readable",
    file: "scripts/tier-source.ts",
    find: 'if (parent?.key !== "source")',
    replace: "if (true)",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails an unregistered test that imports spawn from bun",
    },
  },
  {
    id: "tier rules: a written side-effect import counts as dead",
    file: "scripts/tier-source.ts",
    find: "!onlyBare(specifier) || written.has(specifier)",
    replace: "!onlyBare(specifier)",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a side-effect import that a reached module writes",
    },
  },
  {
    id: "tier rules: a marker name as a key counts",
    file: "scripts/tier-source.ts",
    find: "if (!free || declared.has(node.name))",
    replace: "if (declared.has(node.name))",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "ignores the tier check's marker names written as keys",
    },
  },
  {
    id: "tier rules: a marker name as a binding counts",
    file: "scripts/tier-source.ts",
    find: "if (!free || declared.has(node.name))",
    replace: "if (!free)",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "ignores the tier check's marker names written as keys",
    },
  },
];
