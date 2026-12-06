const daemon = "apps/daemon/src/daemon.test.ts";
const boots = "boots a home, prints one ready line once daemon.json holds its port and token";

export default [
  {
    id: "the host shares no module with user plugins",
    file: "packages/host/src/shared-modules.ts",
    find: "  Bun.plugin({\n",
    replace: "  void ({\n",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the host shares effect's exact exports and none its patterns match",
    file: "packages/host/src/shared-modules.ts",
    find: '? matching(dir, target).map((star) => key.replace("*", star))',
    replace: "? []",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the host leaves @pico/plugin-api to each plugin",
    file: "packages/host/src/shared-modules.ts",
    find: 'const sharedPackages = ["effect", "@pico/plugin-api"];',
    replace: 'const sharedPackages = ["effect"];',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the host shares a file its package's exports leave out",
    file: "packages/host/src/shared-modules.ts",
    find: "return file === undefined ? [] : [[specifier, file] as const];",
    replace: "return [[specifier, file ?? path.join(dir, `dist${subpath.slice(1)}.js`)] as const];",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a plugin loads its own copy of effect for a subpath the host does not share",
    file: "packages/host/src/shared-modules.ts",
    find: "      build.onLoad({ filter: copy }, ({ path }) => {\n",
    replace: "      void (({ path }: { readonly path: string }) => {\n",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a plugin loads its own copy of @pico/plugin-api for a subpath the host does not share",
    file: "packages/host/src/shared-modules.ts",
    find: ".*/node_modules/(${alternatives(sharedPackages)})/`",
    replace: '.*/node_modules/(${alternatives(["effect"])})/`',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the host refuses its own copy of effect to plugins",
    file: "packages/host/src/shared-modules.ts",
    find: "`^(?!${alternatives(ownDirs.map((dir) => `${dir}/`))}).*/node_modules/",
    replace: "`^.*/node_modules/",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a plugin's own copy of a shared module says why before what the daemon does not load",
    file: "packages/host/src/shared-modules.ts",
    find: "`the daemon does not load another copy of ${copy.exec(path)?.[1]}: ${path}; plugins share the daemon's copy`",
    replace:
      "`plugins share the daemon's ${copy.exec(path)?.[1]}, so the daemon does not load another copy of it: ${path}`",
    catcher: { test: daemon, title: boots },
  },
];
