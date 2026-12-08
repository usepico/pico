export default [
  {
    id: "(read, order) a read with options may leave out its order",
    file: "packages/plugin-api/src/transcript.ts",
    find: '      readonly order: "asc" | "desc";',
    replace: '      readonly order?: "asc" | "desc";',
    catcher: {
      typecheck: "packages/plugin-api/test/misuses.ts",
      line: "// @ts-expect-error (read, order) a read with options says which end its limit takes from",
    },
  },
  {
    id: "the static Transcript.tail drops its options",
    file: "packages/plugin-api/src/transcript.ts",
    find: "Transcript.useSync((transcript) => transcript.tail(...args))",
    replace: "Transcript.useSync((transcript) => transcript.tail(args[0]))",
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations the core provides",
    },
  },
];
