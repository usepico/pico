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
    find: 'imports: reading === "test" ? scanned : liveImports(scanned, bare, writtenBare(text, jsx)),',
    replace: "imports: scanned,",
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
    find: "if (!written.has(specifier)) dead.set(",
    replace: "if (written.size >= 0) dead.set(",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a side-effect import that a reached module writes",
    },
  },
  {
    id: "tier rules: a marker name written in code counts as a global",
    file: "scripts/tier-source.ts",
    find: "transpiler.transformSync(unmarked(text))",
    replace: "transpiler.transformSync(text)",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title:
        "ignores names that contain a marker name, and sees a real spawn beside a binding named like one",
    },
  },
  {
    id: "tier rules: a dead bare import drops every import of its module",
    file: "scripts/tier-source.ts",
    find: "if (left > 0) dead.set(specifier, left - 1);",
    replace: "void left;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a live import or re-export of a module that the main block also imports",
    },
  },
];
