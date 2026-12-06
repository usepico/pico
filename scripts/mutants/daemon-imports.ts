export default [
  {
    id: "layer table: the daemon imports only what other apps import",
    file: "scripts/check-deps.ts",
    find: 'daemon: { dir: "apps/daemon", imports: ["host", "protocol", "plugin-api", "plugin"] },',
    replace: 'daemon: { dir: "apps/daemon", imports: ["host", "protocol"] },',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "passes the daemon importing @pico/plugin-api and a builtin plugin's main entry, which another app may not",
    },
  },
  {
    id: "layer table: every app imports what the daemon imports",
    file: "scripts/check-deps.ts",
    find: 'app: { dir: "apps/*", imports: ["host", "protocol"] },',
    replace: 'app: { dir: "apps/*", imports: ["host", "protocol", "plugin-api", "plugin"] },',
    catcher: {
      test: "scripts/check-deps.test.ts",
      title:
        "passes the daemon importing @pico/plugin-api and a builtin plugin's main entry, which another app may not",
    },
  },
  {
    id: "layer table: the daemon reaches builtin plugins through their /api entry",
    file: "scripts/check-deps.ts",
    find: "      return specifier === target.name\n",
    replace: "      return specifier === `${target.name}/api`\n",
    catcher: {
      test: "scripts/check-deps.test.ts",
      title: "fails the daemon reaching a builtin plugin anywhere but its main entry",
    },
  },
];
