import { defaultExclude, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...defaultExclude, "repos/**", "**/*.large.test.{ts,tsx}"],
    allowOnly: false,
    forceRerunTriggers: [],
    // pi-ai ships TypeScript source that imports .html files as text; Bun loads it, Vite cannot.
    server: { deps: { external: [/\/@oh-my-pi\//u] } },
  },
});
