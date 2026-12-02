const tests = "packages/core/src/own-services.test.ts";
const title = "sees only its own plugin services";

export default [
  {
    id: "plugin code sees the plugin services around it",
    file: "packages/core/src/own-services.ts",
    find: "Context.merge(withoutPluginServices(ambient), own)",
    replace: "Context.merge(ambient, own)",
    catcher: { test: tests, title },
  },
  {
    id: "a setup sees the plugin services around the layer",
    file: "packages/core/src/load.ts",
    find: "withOwnServices(setupServices)",
    replace: "Effect.provideContext(setupServices)",
    catcher: { test: tests, title },
  },
  {
    id: "a plugin's finalizers see the services of the fiber that closes its scope",
    file: "packages/core/src/load.ts",
    find: "Scope.close(scope, exit).pipe(withOwnServices(Context.empty()))",
    replace: "Scope.close(scope, exit)",
    catcher: { test: tests, title },
  },
  {
    id: "an action handler sees its caller's other services",
    file: "packages/core/src/invoke.ts",
    find: "withOwnServices(entry.services)",
    replace: "Effect.provideContext(entry.services)",
    catcher: { test: tests, title },
  },
  {
    id: "an action.call handler sees its caller's other services",
    file: "packages/core/src/action-call.ts",
    find: "withOwnServices(registration.services)",
    replace: "Effect.provideContext(registration.services)",
    catcher: { test: tests, title },
  },
  {
    id: "an afterStartup work sees the services around the load",
    file: "packages/core/src/lifecycle.ts",
    find: "withOwnServices(owner.services)",
    replace: "Effect.provideContext(owner.services)",
    catcher: { test: tests, title },
  },
  {
    id: "plugin code sees the host's Providers",
    file: "packages/core/src/own-services.ts",
    find: "  PluginData,\n  Providers,\n  Sessions,\n  Transcript,\n);",
    replace: "  PluginData,\n  Sessions,\n  Transcript,\n);",
    catcher: { test: tests, title },
  },
];
