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
  {
    id: "a plugin directory's stream query boots as an action that does not stream",
    file: "packages/host/src/definition.ts",
    find: "  stream: Schema.Boolean,\n",
    replace: "",
    catcher: {
      test: "packages/host/src/client.test.ts",
      title: "subscribes by name to the stream query of a plugin in a plugin directory",
    },
  },
];
