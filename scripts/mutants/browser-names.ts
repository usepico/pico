export default [
  {
    id: "tier rules: a firefox launch is only a process start",
    file: "scripts/process-starts.ts",
    find: "|firefox|",
    replace: "|",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through a plain firefox command",
    },
  },
  {
    id: "tier rules: a Safari launch is only a process start",
    file: "scripts/process-starts.ts",
    find: "|firefox|safari)",
    replace: "|firefox)",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through Safari opened by name",
    },
  },
  {
    id: "tier rules: a browser name inside a path counts as a launch",
    file: "scripts/process-starts.ts",
    find: "(?![\\w/-]|\\.(?!app\\b))",
    replace: "",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "counts a browser name in spawn arguments only where it names a program",
    },
  },
  {
    id: "tier rules: a browser name at the end of a longer name counts as a launch",
    file: "scripts/process-starts.ts",
    find: "(?<![\\w.-])",
    replace: "",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "counts a browser name in spawn arguments only where it names a program",
    },
  },
  {
    id: "tier rules: a distribution's browser command is only a process start",
    file: "scripts/process-starts.ts",
    find: "(?:-[\\w-]*)?",
    replace: "",
    catcher: {
      test: "scripts/process-starts.test.ts",
      title: "fails a test that launches a browser through a distribution's browser command",
    },
  },
];
