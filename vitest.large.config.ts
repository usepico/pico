import { defaultExclude, defineConfig } from "vitest/config";

// pi-utils puts omp's files under $HOME/$PI_CONFIG_DIR, or under $XDG_*_HOME/omp when that exists.
// Every test process, whatever its HOME, resolves them under /dev/null, where no file can be created.
process.env.PI_CONFIG_DIR = `${"../".repeat(32)}dev/null/pico-tests`;
for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete process.env[name];

// Large tests start a browser or Electron, or install pico with cargo and bun builds; only the
// test:large command runs them.
export default defineConfig({
  test: {
    include: [
      "packages/runtime/src/guide.large.test.ts",
      "packages/runtime/src/mentions.large.test.ts",
      "packages/runtime/src/tool-names.large.test.ts",
      "plugins/shell/src/stop.large.test.ts",
      "plugins/shell/src/tail.large.test.ts",
      "plugins/files-ui/src/list.large.test.ts",
      "plugins/fetch/src/page.large.test.ts",
      "plugins/files-tools/src/large.test.ts",
    ],
    exclude: [...defaultExclude, "repos/**"],
    allowOnly: false,
    forceRerunTriggers: [],
    // pi-ai ships TypeScript source that imports .html files as text; Bun loads it, Vite cannot.
    server: { deps: { external: [/\/@oh-my-pi\//u] } },
  },
});
