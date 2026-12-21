// Builds the desktop app into one directory that `electron <dir>` runs: main.js for Electron's main
// process, and index.html, page.js, worker.js and wa-sqlite.wasm for the window.
// Usage: bun plugins/ui/desktop/scripts/build.ts [--out <dir>]
import { join } from "node:path";

const desktop = join(import.meta.dirname, "..");

const contentSecurityPolicy = [
  "default-src 'none'",
  // Plugin bundles are imported from blob: URLs. Only code already running in the window can make
  // one, and every module the window imports itself is checked against its sha256 first.
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self'",
  "connect-src 'self' ws://127.0.0.1:*",
  "style-src 'unsafe-inline'",
].join("; ");

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>pico</title>
    <style>
      body { font: 14px system-ui, sans-serif; margin: 24px; }
      #plugins > div { border-top: 1px solid #ddd; margin-top: 12px; padding-top: 4px; }
    </style>
  </head>
  <body>
    <div id="root"></div>
    <div id="plugins"></div>
    <script type="module" src="page.js"></script>
  </body>
</html>
`;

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
  await built({
    entrypoints: [join(desktop, "src/page/page.ts"), join(desktop, "src/page/worker.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "[name].js",
    minify: true,
  });
  await Bun.write(
    join(out, "wa-sqlite.wasm"),
    Bun.file(Bun.resolveSync("@effect/wa-sqlite/dist/wa-sqlite.wasm", desktop)),
  );
  await Bun.write(join(out, "index.html"), html);
  await Bun.write(
    join(out, "package.json"),
    `${JSON.stringify({ name: "@usepico/ui-desktop", type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? join(desktop, "dist") : (Bun.argv[at + 1] ?? join(desktop, "dist")));
}
