const report = "packages/host/src/boot-report.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const defaults = "boots a home without pico.toml or state";
const sameId = "fails the boot naming every directory that defines the same plugin id";
const sameName = "fails the boot naming the plugins that would start with one name";

export default [
  {
    id: "one id in two directories names one of them",
    file: "packages/host/src/plugin-conflict.ts",
    find: "id: shared[0].id, plugins: shared",
    replace: "id: shared[0].id, plugins: [shared[0]]",
    catcher: { test: conflict, title: sameId },
  },
  {
    id: "plugins that share a name are named by one of them",
    file: "packages/host/src/plugin-conflict.ts",
    find: "nameOf(shared[0].id), plugins: shared",
    replace: "nameOf(shared[0].id), plugins: [shared[0]]",
    catcher: { test: conflict, title: sameName },
  },
  {
    id: "plugins share a name only when they share an id",
    file: "packages/host/src/plugin-name.ts",
    find: 'export const nameOf = (id: PluginId) => id.slice(id.indexOf("/") + 1);',
    replace: "export const nameOf = (id: PluginId) => id;",
    catcher: { test: conflict, title: sameName },
  },
  {
    id: "a shared-name failure tells the user what to do",
    file: "packages/host/src/plugin-conflict.ts",
    find: "which names a plugin's data directory, keys and actions`;",
    replace: "which names a plugin's data directory, keys and actions; turn all but one off`;",
    catcher: { test: conflict, title: sameName },
  },
  {
    id: "a plugin conflicts with itself",
    file: "packages/host/src/plugin-conflict.ts",
    find: "group.length > 1",
    replace: "group.length > 0",
    catcher: { test: report, title: defaults },
  },
];
