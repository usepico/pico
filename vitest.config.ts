import { defaultExclude, defineConfig } from "vitest/config";
import { textImports } from "./scripts/vitest-text-imports.ts";

// pi-utils puts omp's files under $HOME/$PI_CONFIG_DIR, or under $XDG_*_HOME/omp when that exists.
// Every test process, whatever its HOME, resolves them under /dev/null, where no file can be created.
process.env.PI_CONFIG_DIR = `${"../".repeat(32)}dev/null/pico-tests`;
for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete process.env[name];

// Bun reads this when a process starts, so the test processes trust the certificate that
// secureSite of @usepico/images/testing serves with.
process.env.NODE_EXTRA_CA_CERTS = `${import.meta.dirname}/plugins/images/test/tls/cert.pem`;

export default defineConfig({
  plugins: [textImports],
  test: {
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...defaultExclude, "repos/**", "**/*.large.test.{ts,tsx}"],
    allowOnly: false,
    // --changed follows imports, which reach none of these, so a change to one runs every test.
    forceRerunTriggers: [
      "**/bun.lock",
      "**/package.json",
      "**/patches/**",
      "**/tsconfig*.json",
      "**/vitest*.config.ts",
      "**/scripts/vitest-text-imports.ts",
    ],
    // pi-ai ships TypeScript source that imports .html files as text; Bun loads it, Vite cannot.
    server: { deps: { external: [/\/@oh-my-pi\//u] } },
  },
});
