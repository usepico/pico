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
    find: '  if (!specifier.startsWith(".")) return { paths: [] };\n',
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
    id: "tier rules: a test file that an import or exports target names is not followed",
    file: "scripts/check-test-tiers.ts",
    find: 'if (codeFile.test(path) || extname(path) === "") return { paths: [path] };',
    replace:
      'if (codeFile.test(path) || extname(path) === "") return { paths: testFile.test(path) ? [] : [path] };',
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
    id: "tier rules: a JSON or CSS file is reported",
    file: "scripts/check-test-tiers.ts",
    find: "  if (dataFile.test(path)) return { paths: [] };\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reads only code, not the JSON or CSS",
    },
  },
  {
    id: "tier rules: an extensionless file is not followed",
    file: "scripts/check-test-tiers.ts",
    find: ' || extname(path) === ""',
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "follows an extensionless file that an exports target or a relative import names",
    },
  },
  {
    id: "tier rules: a target is placed by the path that names it, not the file a symlink reaches",
    file: "scripts/check-test-tiers.ts",
    find: "const real = realpathSync(resolved);",
    replace: "const real = resolved;",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports an exports target or a relative import that a symlink resolves outside",
    },
  },
  {
    id: "tier rules: a target that resolves outside the repository is followed",
    file: "scripts/check-test-tiers.ts",
    find: "  if (!inRepo(path)) return { why: `${named} resolves to ${real}, outside the repository` };\n",
    replace: "",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports an exports target or a relative import that a symlink resolves outside",
    },
  },
  {
    id: "tier rules: a relative import that resolves to no file is skipped",
    file: "scripts/check-test-tiers.ts",
    find: '{ why: "it resolves to no file" }',
    replace: "{ paths: [] }",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "reports a relative import that resolves to no file",
    },
  },
  {
    id: "tier rules: a file with an unknown extension is skipped",
    file: "scripts/check-test-tiers.ts",
    find: '  return { why: `unknown file extension "${extname(path)}" for ${path}` };',
    replace: "  return { paths: [] };",
    catcher: {
      test: "scripts/check-test-tiers.test.ts",
      title: "and an import or exports target with an unknown file extension",
    },
  },
];
