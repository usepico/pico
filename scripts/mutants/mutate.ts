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
    id: "a catcher whose file is gone passes",
    file: "scripts/mutate-runner.ts",
    find: "if (!exists(catcherPath(mutant.catcher)))",
    replace: "if (false)",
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
    find: `  if (changes.length > 0)
    return { kind: "dirty"`,
    replace: `  if (false)
    return { kind: "dirty"`,
    catcher: { test: "scripts/mutate.test.ts", title: "refuses a tree with changes" },
  },
  {
    id: "a failing baseline is ignored",
    file: "scripts/mutate-runner.ts",
    find: `  if (failures.length > 0) return { kind: "baseline", failures };
`,
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "stops before any mutant when a catcher already fails",
    },
  },
  {
    id: "a catcher that matches no test passes the baseline",
    file: "scripts/mutate-runner.ts",
    find: 'if (verdict.kind !== "passed") failures.push',
    replace: 'if (verdict.kind === "failed" || verdict.kind === "broken") failures.push',
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "stops before any mutant when a catcher matches no test",
    },
  },
  {
    id: "mutated files stay mutated",
    file: "scripts/mutate-runner.ts",
    find: `      for (const [file, text] of plan.originals) workspace.write(file, text);
`,
    replace: "",
    catcher: {
      test: "scripts/mutate.test.ts",
      title: "records a mutant its catcher fails on as caught",
    },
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
