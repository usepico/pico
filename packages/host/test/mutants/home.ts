const report = "packages/host/src/boot-report.test.ts";
const dirs = "packages/host/src/plugin-dirs.test.ts";
const defaults = "boots a home without pico.toml or state";
const disabled = "never sets up a plugin whose table in pico.toml says enabled = false";
const skips = "reads each directory in <home>/user/plugins after the built-in root";

export default [
  {
    id: "pico.toml is read from the home itself",
    file: "packages/host/src/home.ts",
    find: 'path.join(root, "user", "pico.toml")',
    replace: 'path.join(root, "pico.toml")',
    catcher: { test: report, title: disabled },
  },
  {
    id: "user plugins are read from <home>/plugins",
    file: "packages/host/src/home.ts",
    find: 'path.join(root, "user", "plugins")',
    replace: 'path.join(root, "plugins")',
    catcher: { test: dirs, title: skips },
  },
  {
    id: "pico.db sits in the home itself",
    file: "packages/host/src/home.ts",
    find: 'database: path.join(root, "state", "pico.db")',
    replace: 'database: path.join(root, "pico.db")',
    catcher: { test: report, title: defaults },
  },
  {
    id: "plugin data goes under <home>/state",
    file: "packages/host/src/home.ts",
    find: 'data: path.join(root, "data")',
    replace: 'data: path.join(root, "state")',
    catcher: { test: report, title: defaults },
  },
];
