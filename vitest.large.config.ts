import { defaultExclude, defineConfig } from "vitest/config";

// Large tests start a browser or Electron; only the test:large command runs them.
export default defineConfig({
  test: {
    include: ["**/*.large.test.{ts,tsx}"],
    exclude: [...defaultExclude, "repos/**"],
    allowOnly: false,
    forceRerunTriggers: [],
  },
});
