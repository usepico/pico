import { defaultExclude, defineConfig } from "vitest/config";
import { textImports } from "./scripts/vitest-text-imports.ts";

// pi-utils puts omp's files under $HOME/$PI_CONFIG_DIR, or under $XDG_*_HOME/omp when that exists.
// Every test process, whatever its HOME, resolves them under /dev/null, where no file can be created.
process.env.PI_CONFIG_DIR = `${"../".repeat(32)}dev/null/pico-tests`;
for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete process.env[name];

export default defineConfig({
  plugins: [textImports],
  // The renderer imports react-native; its tests render with react-native-web into a DOM.
  resolve: { alias: [{ find: /^react-native$/u, replacement: "react-native-web" }] },
  test: {
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...defaultExclude, "repos/**", "**/*.large.test.{ts,tsx}"],
    allowOnly: false,
    forceRerunTriggers: [],
    // pi-ai ships TypeScript source that imports .html files as text; Bun loads it, Vite cannot.
    server: { deps: { external: [/\/@oh-my-pi\//u] } },
  },
});
