export default [
  {
    id: "the host layer passes on no Client",
    file: "packages/host/src/layer.ts",
    find: "Layer.merge(bootReport(hosted, planned, warnings, booted), client)",
    replace: "Layer.merge(bootReport(hosted, planned, warnings, booted), Layer.empty)",
    catcher: {
      test: "packages/host/src/client.test.ts",
      title: "calls by name the host's actions that the model never sees",
    },
  },
];
