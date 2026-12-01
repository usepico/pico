export default [
  {
    id: "a find that matches no text passes",
    file: "scripts/mutate-runner.ts",
    find: "if (found !== 1 || occurrences(current, find) !== 1)",
    replace: "if (found > 1)",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a find that matches no text or two texts as stale",
    },
  },
  {
    id: "a find that matches twice passes",
    file: "scripts/mutate-runner.ts",
    find: "if (found !== 1 || occurrences(current, find) !== 1)",
    replace: "if (found === 0 || occurrences(current, find) === 0)",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a find that matches no text or two texts as stale",
    },
  },
  {
    id: "overlapping matches count once",
    file: "scripts/mutate-runner.ts",
    find: "at = text.indexOf(find, at + 1)",
    replace: "at = text.indexOf(find, at + find.length)",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a find that matches no text or two texts as stale",
    },
  },
  {
    id: "--check reports a stale catalog as checked",
    file: "scripts/mutate-runner.ts",
    find: `  return problems.length > 0
    ? { kind: "stale", problems }`,
    replace: `  return false
    ? { kind: "stale", problems }`,
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "reports a find that matches no text or two texts as stale",
    },
  },
  {
    id: "a tree with changes is not refused",
    file: "scripts/mutate-runner.ts",
    find: '  if (changes.length > 0) return { kind: "dirty", files: statusLines(changes) };\n',
    replace: "",
    catcher: { test: "scripts/mutate.test.ts", title: "refuses a tree with changes" },
  },
  {
    id: "a failing baseline is ignored",
    file: "scripts/mutate-runner.ts",
    find: '  if (failures.length > 0) return { kind: "baseline", failures };\n',
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "stops before any mutant when a catcher already fails",
    },
  },
  {
    id: "a catcher that matches no test passes the baseline",
    file: "scripts/mutate-runner.ts",
    find: 'if (verdict.kind === "passed") passed++;',
    replace: 'if (verdict.kind === "passed" || verdict.kind === "empty") passed++;',
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "stops before any mutant when a catcher matches no test",
    },
  },
  {
    id: "mutated files stay mutated",
    file: "scripts/mutate-runner.ts",
    find: "      files.write(file, original);\n",
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "records a mutant its catcher fails on as caught",
    },
  },
  {
    id: "a file that changed while its mutant ran is restored anyway",
    file: "scripts/mutate-runner.ts",
    find: "if (files.read(file) !== mutated)",
    replace: "if (false)",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "leaves a mutated file that changed while its mutant ran as found",
    },
  },
  {
    id: "a restore that throws stops the restores after it",
    file: "scripts/mutate-runner.ts",
    find: "      return [`${file} may still hold its mutant, because restoring it failed: ${String(error)}`];",
    replace: "      throw error;",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "tries to restore every file of a mutant when one restore throws",
    },
  },
  {
    id: "the tree is not checked before each mutant",
    file: "scripts/mutate-runner.ts",
    find: '      if (changed.length > 0) return { kind: "interfered", files: statusLines(changed), results };\n',
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "never overwrites an edit made while the baseline runs",
    },
  },
  {
    id: "the tree is not checked after the last mutant",
    file: "scripts/mutate-runner.ts",
    find: '  if (after.length > 0) return { kind: "interfered", files: statusLines(after), results };\n',
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "stops when another file changes while the last mutant runs",
    },
  },
  {
    id: "the baseline prints no time",
    file: "scripts/mutate-runner.ts",
    find: "catchers pass, ${seconds(began)}",
    replace: "catchers pass",
    catcher: { test: "scripts/mutate.test.ts", title: "prints the time of each area's baseline" },
  },
  {
    id: "the run prints no total",
    file: "scripts/mutate-runner.ts",
    find: "  workspace.log(`total: ${mutants.length} mutants, ${seconds(started)}`);\n",
    replace: "",
    catcher: { test: "scripts/mutate.test.ts", title: "prints the time of each area's baseline" },
  },
  {
    id: "a survivor exits 0",
    file: "scripts/mutate-runner.ts",
    find: 'report.results.every(({ outcome }) => outcome === "caught")',
    replace: 'report.results.every(({ outcome }) => outcome !== "error")',
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "records a mutant its catcher fails on as caught",
    },
  },
  {
    id: "a mutant applies only its first edit",
    file: "scripts/mutate-runner.ts",
    find: "  for (const { file, find, replace } of mutant.edits) {",
    replace: "  for (const { file, find, replace } of mutant.edits.slice(0, 1)) {",
    catcher: { test: "scripts/mutate.test.ts", title: "applying every edit of a mutant at once" },
  },
  {
    id: "a catcher that cannot run counts as a catch",
    file: "scripts/mutate-runner.ts",
    find: 'verdict.kind === "failed" ? "caught"',
    replace: 'verdict.kind !== "passed" ? "caught"',
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "counts a catcher that cannot run under a mutant as an error",
    },
  },
  {
    id: "a catalog may carry keys the runner does not know",
    file: "scripts/mutate-runner.ts",
    find: '{ onExcessProperty: "error" }',
    replace: '{ onExcessProperty: "ignore" }',
    catcher: { test: "scripts/mutate.test.ts", title: "decodes a catalog" },
  },
  {
    id: "an extra edit always takes the mutant's file",
    file: "scripts/mutate-runner.ts",
    find: "...also.map((edit) => ({ ...edit, file: edit.file ?? file }))",
    replace: "...also.map((edit) => ({ ...edit, file }))",
    catcher: { test: "scripts/mutate.test.ts", title: "decodes a catalog" },
  },
];
