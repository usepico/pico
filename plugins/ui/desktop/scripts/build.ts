// Builds the desktop app into one directory that `electron <dir>` runs: main.js for Electron's main
// process, and preload.cjs for what the window's page may ask of it. The page is the home's, which each
// start of pico builds.
// Usage: bun plugins/ui/desktop/scripts/build.ts [--out <dir>]
import { join } from "node:path";

const desktop = join(import.meta.dirname, "..");

const built = async (config: Bun.BuildConfig) => {
  const result = await Bun.build(config);
  if (!result.success) throw new AggregateError(result.logs, "the desktop build failed");
};

export const build = async (out: string) => {
  await built({
    entrypoints: [join(desktop, "src/main/main.ts")],
    outdir: out,
    target: "node",
    format: "esm",
    external: ["electron"],
    naming: "main.js",
  });
  // Electron loads the preload script of a sandboxed page only as CommonJS.
  await built({
    entrypoints: [join(desktop, "src/main/preload.ts")],
    outdir: out,
    target: "browser",
    format: "cjs",
    external: ["electron"],
    naming: "preload.cjs",
  });
  await Bun.write(
    join(out, "package.json"),
    `${JSON.stringify({ name: "@usepico/ui-desktop", type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? join(desktop, "dist") : (Bun.argv[at + 1] ?? join(desktop, "dist")));
}
