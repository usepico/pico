export default [
  {
    id: "Providers.register registers under another name",
    file: "packages/plugin-api/src/providers.ts",
    find: "Providers.use((providers) => providers.register(...args));",
    replace: "Providers.use((providers) => providers.register(`${args[0]}-renamed`, args[1]));",
    catcher: {
      test: "packages/core/src/providers.test.ts",
      title: "gets the model calls whose Context names it",
    },
  },
  {
    id: "a provider returns model and seen itself",
    file: "packages/plugin-api/src/providers.ts",
    find: 'export type ProviderResult = Without<ModelResult, "model" | "seen">;',
    replace: "export type ProviderResult = ModelResult;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: "        Effect.succeed({",
    },
  },
  {
    id: "a provider may not read the model it was called for",
    file: "packages/plugin-api/src/providers.ts",
    find: "    context: Context & { readonly model: ModelRef },",
    replace: "    context: Context,",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: '            { type: "text", text: `${context.model.model} read ${context.messages.length}` },',
    },
  },
  {
    id: "setup cannot register a provider",
    file: "packages/plugin-api/src/setup-services.ts",
    find: "export type SetupServices = PluginData | Hooks | Providers | Transcript | Keys | Lifecycle;",
    replace: "export type SetupServices = PluginData | Hooks | Transcript | Keys | Lifecycle;",
    catcher: {
      typecheck: "packages/plugin-api/test/examples.ts",
      line: '    Providers.register("echoing", {',
    },
  },
];
