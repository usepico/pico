export default [
  {
    id: "nested vitest list: writes the outer fs module cache",
    file: "scripts/test-tiers.test.ts",
    find: '"--json", "--no-fsModuleCache"]',
    replace: '"--json"]',
    catcher: {
      test: "scripts/test-tiers.test.ts",
      title: "lists without writing to the vitest caches in the node_modules it links",
    },
  },
  {
    id: "nested vitest run: writes the outer fs module cache",
    file: "scripts/mutate-cli.test.ts",
    find: "vitest run --no-fsModuleCache --no-cache",
    replace: "vitest run --no-cache",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs vitest without writing to the vitest caches in the node_modules it links",
    },
  },
  {
    id: "nested vitest run: writes the outer results cache",
    file: "scripts/mutate-cli.test.ts",
    find: "vitest run --no-fsModuleCache --no-cache",
    replace: "vitest run --no-fsModuleCache",
    catcher: {
      test: "scripts/mutate-cli.test.ts",
      title: "runs vitest without writing to the vitest caches in the node_modules it links",
    },
  },
];
