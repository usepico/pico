export default [
  {
    id: "--changed takes an area, --only or --check",
    file: "scripts/mutate.ts",
    find: `    changed !== undefined &&
    (options.areas.length > 0 || options.only !== undefined || options.check)`,
    replace: "    false",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "takes no area, --only or --check beside --changed",
    },
  },
  {
    id: "--changed is an unknown flag",
    file: "scripts/mutate.ts",
    find: '    else if (arg === "--changed" && args[i + 1] !== undefined) options.changed = args[++i];\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads no catalog at base",
    file: "scripts/mutate.ts",
    find: "        base: bases[index],",
    replace: "        base: undefined,",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads a catalog at base from HEAD",
    file: "scripts/mutate.ts",
    find: 'git("show", `${since}:${file}`)',
    replace: 'git("show", `HEAD:${file}`)',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file, beside a catalog new at head",
    },
  },
  {
    id: "--changed finds no renames",
    file: "scripts/mutate.ts",
    find: '    "-M",\n',
    replace: '    "--no-renames",\n',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed counts context lines as added",
    file: "scripts/mutate.ts",
    find: '    "-U0",\n',
    replace: '    "-U3",\n',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads no file at HEAD",
    file: "scripts/mutate.ts",
    find: 'read: (path) => readFileSync(join(root, path), "utf8"),',
    replace: 'read: () => "",',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed exits 0 on an uncovered file",
    file: "scripts/mutate.ts",
    find: "print(renderGated(gated), gatedExitCode(gated));",
    replace: "print(renderGated(gated), 0);",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed runs no added mutant",
    file: "scripts/mutate.ts",
    find: "gate(change, space, applied)",
    replace: "gate({ ...change, catalogs: [] }, space, applied)",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file, beside a catalog new at head",
    },
  },
  {
    id: "--changed reads a catalog new at head from base",
    file: "scripts/mutate.ts",
    find: 'atBase.has(file) ? git("show", `${since}:${file}`) : undefined',
    replace: 'git("show", `${since}:${file}`)',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file, beside a catalog new at head",
    },
  },
  {
    id: "a failed git command passes on its empty output",
    file: "scripts/mutate.ts",
    find: "  if (result.exitCode === 0) return result.stdout.toString();\n",
    replace: "  return result.stdout.toString();\n",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "exits 2 with git's error when the base names no commit",
    },
  },
  {
    id: "--changed compares against the base, not where HEAD left it",
    file: "scripts/mutate.ts",
    find: 'const since = git("merge-base", base, "HEAD").trim();',
    replace: "const since = base;",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "compares against the commit where HEAD left the base",
    },
  },
];
