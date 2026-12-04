export default [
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
