const everyMutantOnce = {
  test: "scripts/mutate-cli.test.ts",
  title: "runs each mutant of every area in exactly one shard",
};
const malformed = {
  test: "scripts/mutate-cli.test.ts",
  title: "refuses a shard that is not <index>/<count> with 1 <= index <= count",
};

export default [
  {
    id: "a shard runs every catcher's mutants",
    file: "scripts/mutate-shard.ts",
    find: "turn % count === index - 1",
    replace: "true",
    catcher: everyMutantOnce,
  },
  {
    id: "shard indexes count from 0",
    file: "scripts/mutate-shard.ts",
    find: "turn % count === index - 1",
    replace: "turn % count === index",
    catcher: everyMutantOnce,
  },
  {
    id: "shards take contiguous blocks of catchers",
    file: "scripts/mutate-shard.ts",
    find: "turn % count === index - 1",
    replace: "Math.floor((turn * count) / catchers.length) === index - 1",
    catcher: everyMutantOnce,
  },
  {
    id: "a shard deals mutants rather than catchers",
    file: "scripts/mutate-shard.ts",
    find: "mutants.map(({ catcher }) => baselineKey(catcher))",
    replace: "mutants.map(({ id }) => id)",
    also: [
      {
        find: "mutants.filter(({ catcher }) => mine.has(baselineKey(catcher)))",
        replace: "mutants.filter(({ id }) => mine.has(id))",
      },
    ],
    catcher: everyMutantOnce,
  },
  {
    id: "a shard index above the count is accepted",
    file: "scripts/mutate-shard.ts",
    find: "return index <= count ? { index, count } : undefined;",
    replace: "return { index, count };",
    catcher: malformed,
  },
  {
    id: "a shard index of 0 is accepted",
    file: "scripts/mutate-shard.ts",
    find: "/^([1-9]\\d*)\\/",
    replace: "/^(\\d+)\\/",
    catcher: malformed,
  },
  {
    id: "a shard with text around it is accepted",
    file: "scripts/mutate-shard.ts",
    find: "/^([1-9]\\d*)\\/([1-9]\\d*)$/u",
    replace: "/([1-9]\\d*)\\/([1-9]\\d*)/u",
    catcher: malformed,
  },
];
