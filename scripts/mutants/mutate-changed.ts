export default [
  {
    id: "a mutant unchanged since base counts",
    file: "scripts/mutate-changed.ts",
    find: "(_, index) => !before.some((entry) => isDeepStrictEqual(entry, entries[index])),",
    replace: "() => true,",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "an also edit covers its file",
    file: "scripts/mutate-changed.ts",
    find: "mutants.filter(({ edits: [first] }) => first?.file === path)",
    replace: "mutants.filter(({ edits }) => edits.some(({ file }) => file === path))",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "--changed checks a tree with changes",
    file: "scripts/mutate-changed.ts",
    find: '  if (changes.length > 0)\n    return { kind: "dirty", files: changes.map(({ status, path }) => `${status} ${path}`) };\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "refuses a tree with changes before it loads the change",
    },
  },
  {
    id: "added mutants with no changed source file are nothing to check",
    file: "scripts/mutate-changed.ts",
    find: "if (sources.length === 0 && mutants.length === 0)",
    replace: "if (sources.length === 0)",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "added mutants do not run",
    file: "scripts/mutate-changed.ts",
    find: "mutants.length > 0 ? await run(mutants, workspace, applied) : undefined",
    replace: "undefined",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "a covered file counts as uncovered",
    file: "scripts/mutate-changed.ts",
    find: "if (ids.length === 0) uncovered.push(path);",
    replace: "uncovered.push(path);",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "passes when every changed source file has an added mutant and its catcher catches it",
    },
  },
  {
    id: "the listing leaves out a file's mutants",
    file: "scripts/mutate-changed.ts",
    find: 'ids.length > 0 ? ids : ["no added or changed mutant"]',
    replace: '["no added or changed mutant"]',
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts a mutant added or changed since base for its file",
    },
  },
  {
    id: "the failure leaves out what to do",
    file: "scripts/mutate-changed.ts",
    find: '              "Add a mutant for each new or changed behavior in these files to the package\'s catalog (packages/<package>/test/mutants/, apps/<app>/test/mutants/, plugins/<plugin>/test/mutants/, or scripts/mutants/ for scripts), with `file` set to the source file and the test that pins the behavior as its catcher. No flag, comment or list skips a file.",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "an uncovered file passes",
    file: "scripts/mutate-changed.ts",
    find: "    gated.uncovered.length === 0 &&\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a survivor passes",
    file: "scripts/mutate-changed.ts",
    find: "exitCode(gated.report) === 0",
    replace: "true",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails on an added mutant its catcher does not catch",
    },
  },
  {
    id: "nothing to check fails",
    file: "scripts/mutate-changed.ts",
    find: '  gated.kind === "nothing" ||\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "says there is nothing to check when a change renames a file or only deletes lines",
    },
  },
  {
    id: "the listing leaves out why a file counts every added line",
    file: "scripts/mutate-changed.ts",
    find: "    if (unparsed !== undefined)\n",
    replace: "    if (false)\n",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "counts every added non-blank line as code in a file the parser cannot read",
    },
  },
  {
    id: "--changed loads the change before it refuses a dirty tree",
    file: "scripts/mutate-changed.ts",
    find: "const changes = await workspace.changes();",
    replace: "const changes = await load().then(() => workspace.changes());",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "refuses a tree with changes before it loads the change",
    },
  },
  {
    id: "an app's catalog is never loaded",
    file: "scripts/mutate-changed.ts",
    find: '  "apps/*/test/mutants/*.ts",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file of an app, from the app's catalog",
    },
  },
  {
    id: "an app's source file needs no mutant",
    file: "scripts/mutate-changed.ts",
    find: "/^(?:(?:apps|packages|plugins)\\/[^/]+\\/src|scripts)\\/.+\\.tsx?$/su",
    replace: "/^(?:(?:packages|plugins)\\/[^/]+\\/src|scripts)\\/.+\\.tsx?$/su",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "a plugin's catalog is never loaded",
    file: "scripts/mutate-changed.ts",
    find: '  "plugins/*/test/mutants/*.ts",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file of a plugin, from the plugin's catalog",
    },
  },
  {
    id: "a plugin's source file needs no mutant",
    file: "scripts/mutate-changed.ts",
    find: "/^(?:(?:apps|packages|plugins)\\/[^/]+\\/src|scripts)\\/.+\\.tsx?$/su",
    replace: "/^(?:(?:apps|packages)\\/[^/]+\\/src|scripts)\\/.+\\.tsx?$/su",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
  {
    id: "the failure names no plugin catalog",
    file: "scripts/mutate-changed.ts",
    find: "plugins/<plugin>/test/mutants/, ",
    replace: "",
    catcher: {
      test: "scripts/mutate-changed.test.ts",
      title: "fails naming each source file that gained code",
    },
  },
];
