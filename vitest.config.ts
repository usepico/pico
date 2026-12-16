import { defaultExclude, defineConfig } from "vitest/config";

// pi-utils puts omp's files under $HOME/$PI_CONFIG_DIR, or under $XDG_*_HOME/omp when that exists.
// Every test process, whatever its HOME, resolves them under /dev/null, where no file can be created.
process.env.PI_CONFIG_DIR = `${"../".repeat(32)}dev/null/pico-tests`;
for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete process.env[name];

export default defineConfig({
  // Bun imports a .md file `with { type: "text" }` as its contents; Vite has no loader for it.
  plugins: [
    {
      name: "md-as-text",
      enforce: "pre",
      load: async (id) =>
        id.endsWith(".md") ? `export default ${JSON.stringify(await Bun.file(id).text())};` : null,
    },
  ],
  test: {
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...defaultExclude, "repos/**", "**/*.large.test.{ts,tsx}"],
    allowOnly: false,
    forceRerunTriggers: [],
    // pi-ai ships TypeScript source that imports .html files as text; Bun loads it, Vite cannot.
    server: { deps: { external: [/\/@oh-my-pi\//u] } },
  },
});
