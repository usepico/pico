export default [
  {
    id: "S1's row 1014 is a run-start",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '{ seq: 1014, kind: "resume", data: `{}` }',
    replace: '{ seq: 1014, kind: "run-start", data: `{}` }',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's row 1003 saw a seq written as a string",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '"seen":1002,',
    replace: '"seen":"1002",',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes the 17 entries of S1 in design section 6",
    },
  },
  {
    id: "S1's first input asks another question",
    file: "packages/plugin-api/src/testing/s1.ts",
    find: '怎么回事"}',
    replace: '为什么"}',
    catcher: {
      test: "packages/plugin-api/src/testing/s1.test.ts",
      title: "is the session and the 17 rows that design section 6 shows",
    },
  },
];
