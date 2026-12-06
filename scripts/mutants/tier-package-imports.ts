export default [
  {
    id: "tier rules: a @pico/* import is not followed",
    file: "scripts/check-test-tiers.ts",
    find: "  if (name !== undefined) return packageEntry(root, packages, from, specifier, name);\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a @pico package import through the exports of the package it names",
    },
  },
  {
    id: "tier rules: a third-party package is followed",
    file: "scripts/check-test-tiers.ts",
    find: '  if (!specifier.startsWith(".")) return undefined;\n',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "and leaves a third-party package unfollowed",
    },
  },
  {
    id: "tier rules: a @pico/* import it cannot follow goes unreported",
    file: "scripts/check-test-tiers.ts",
    find: "return [...problems, ...unfollowed.values()];",
    replace: "return problems;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports each @pico package import it cannot follow to a file once",
    },
  },
  {
    id: "tier rules: a package without package.json reads as one without the subpath",
    file: "scripts/check-test-tiers.ts",
    find: "  if (!existsSync(join(root, manifest))) return { why: `${manifest} does not exist` };\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports each @pico package import it cannot follow to a file once",
    },
  },
  {
    id: "tier rules: an exports target that does not exist is read",
    file: "scripts/check-test-tiers.ts",
    find: "  if (missing !== undefined) return { why: `its exports target ${missing} does not exist` };\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports each @pico package import it cannot follow to a file once",
    },
  },
  {
    id: "tier rules: an import it cannot follow is reported once per test",
    file: "scripts/check-test-tiers.ts",
    find: "        `${from} ${specifier}`,",
    replace: "        `${test} ${from} ${specifier}`,",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports each @pico package import it cannot follow to a file once",
    },
  },
  {
    id: "tier rules: a package's own name is read only from the layer table",
    file: "scripts/check-deps.ts",
    find: "own !== undefined && publishedBy(own.root).name === name ? own : packageOfName(name)",
    replace: "packageOfName(name)",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows a @pico package import through the exports of the package it names",
    },
  },
  {
    id: "tier rules: a test file that a package exports is not followed",
    file: "scripts/check-test-tiers.ts",
    find: "files.filter((file) => codeFile.test(file))",
    replace: "files.filter((file) => codeFile.test(file) && !testFile.test(file))",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows an import to a test file that a package exports or a reached module imports",
    },
  },
  {
    id: "tier rules: a test file that a reached module imports is not followed",
    file: "scripts/check-test-tiers.ts",
    find: "inRepo(path) && codeFile.test(path) ? path : undefined",
    replace: "inRepo(path) && codeFile.test(path) && !testFile.test(path) ? path : undefined",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows an import to a test file that a package exports or a reached module imports",
    },
  },
  {
    id: "tier rules: an exports target outside the repository is not refused",
    file: "scripts/check-test-tiers.ts",
    find: "  const outside = files.find((file) => !inRepo(file));\n  if (outside !== undefined)\n    return { why: `its exports target ${outside} is outside the repository` };\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "and reports an exports target outside the repository",
    },
  },
  {
    id: "tier rules: a data file that a package exports reads as code",
    file: "scripts/check-test-tiers.ts",
    find: "files.filter((file) => codeFile.test(file))",
    replace: "files",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reads only code, not the JSON",
    },
  },
];
