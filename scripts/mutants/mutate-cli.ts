export default [
  {
    id: "--changed takes an area, --only or --check",
    file: "scripts/mutate.ts",
    find: "    changed !== undefined,\n",
    replace: "",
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
    find: "      base: bases[index],",
    replace: "      base: undefined,",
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
    find: '"--name-status", "-M"',
    replace: '"--name-status", "--no-renames"',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed counts context lines as added",
    file: "scripts/mutate.ts",
    find: '        "-U0",\n',
    replace: '        "-U3",\n',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads no file at HEAD",
    file: "scripts/mutate.ts",
    find: 'read: (path) => git("cat-file", "blob", `HEAD:${path}`),',
    replace: 'read: () => "",',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads a source file through its symlink",
    file: "scripts/mutate.ts",
    find: 'read: (path) => git("cat-file", "blob", `HEAD:${path}`),',
    replace: 'read: (path) => readFileSync(join(root, path), "utf8"),',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "names each source file whose committed content gained code",
    },
  },
  {
    id: "--changed diffs a file through its diff driver",
    file: "scripts/mutate.ts",
    find: '        "--no-textconv",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "names each source file whose committed content gained code",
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
    find: "gate(() => changeSince(changed), space, applied)",
    replace:
      "gate(async () => ({ ...(await changeSince(changed)), catalogs: [] }), space, applied)",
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
  {
    id: "--changed reads git's file list as lines",
    file: "scripts/mutate.ts",
    find: '"diff", "-z", "--name-status"',
    replace: '"diff", "--name-status"',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed reads the base tree as lines",
    file: "scripts/mutate.ts",
    find: '"ls-tree", "-r", "-z"',
    replace: '"ls-tree", "-r"',
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "names each source file that gained code whatever git would quote in its name",
    },
  },
  {
    id: "--changed skips a file git calls binary",
    file: "scripts/mutate.ts",
    find: '        "--text",\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "names each source file that gained code whatever git would quote in its name",
    },
  },
  {
    id: "--changed diffs a renamed file from its new path",
    file: "scripts/mutate.ts",
    find: "`${since}:${from}`",
    replace: "`${since}:${to}`",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "fails naming a file whose code changed when its only mutant is unchanged since base",
    },
  },
  {
    id: "--changed runs a catalog before it refuses a dirty tree",
    file: "scripts/mutate.ts",
    find: "gate(() => changeSince(changed), space, applied)",
    replace: "changeSince(changed).then((change) => gate(async () => change, space, applied))",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "refuses a tree with changes before it runs a catalog in it",
    },
  },
  {
    id: "mutate leaves its scratch dir behind",
    file: "scripts/mutate.ts",
    find: '  process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "exits 2 with git's error when the base names no commit",
    },
  },
  {
    id: "--changed leaves its base catalog copies behind when stopped",
    file: "scripts/mutate.ts",
    find: '  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "removes its temporary dirs when stopped while it reads a catalog at base",
    },
  },
  {
    id: "a plugin's area is its directory name",
    file: "scripts/mutate.ts",
    find: "`plugin-${dir}`",
    replace: "dir",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs a plugin's catalog when named by its area, plugin-<dir>",
    },
  },
  {
    id: "catalogs in two directories that share an area load",
    file: "scripts/mutate.ts",
    find: "if (dirs.length > 1)",
    replace: "if (dirs.length > 2)",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "refuses catalogs in two directories that share an area",
    },
  },
  {
    id: "two catalogs in one directory share an area",
    file: "scripts/mutate.ts",
    find: "[...new Set(ofArea.map(dirname))]",
    replace: "ofArea",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs the mutant added for a changed file, beside a catalog new at head",
    },
  },
  {
    id: "--shard takes an area, --only, --check or --changed",
    file: "scripts/mutate.ts",
    find: "    options.shard !== undefined,\n",
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "takes no area, --only, --check or --changed beside --shard",
    },
  },
  {
    id: "--shard is an unknown flag",
    file: "scripts/mutate.ts",
    find: '    else if (arg === "--shard" && args[i + 1] !== undefined) options.shard = args[++i];\n',
    replace: "",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs each mutant of every area in exactly one shard",
    },
  },
  {
    id: "--shard runs every mutant",
    file: "scripts/mutate.ts",
    find: "shard === undefined ? selected : shardOf(selected, shard)",
    replace: "selected",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs each mutant of every area in exactly one shard",
    },
  },
  {
    id: "a malformed --shard runs every mutant",
    file: "scripts/mutate.ts",
    find: "if (options.shard !== undefined && shard === undefined)",
    replace: "if (false)",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "refuses a shard that is not <index>/<count> with 1 <= index <= count",
    },
  },
  {
    id: "an empty --shard fails as no mutant selected",
    file: "scripts/mutate.ts",
    find: "if (mutants.length === 0 && shard !== undefined)",
    replace: "if (false)",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "passes a shard that holds no mutant, saying it is empty",
    },
  },
];
