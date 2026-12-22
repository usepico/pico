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

const styles = `
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body { font: 13px system-ui, sans-serif; display: flex; flex-direction: column; }
  button { font: inherit; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  #root { border-top: 1px solid #ddd; padding: 2px 8px; font-size: 12px; color: #555; }
  #root main, #root section { display: flex; gap: 12px; align-items: center; }
  #root p { margin: 0; }
  .pico-spaces { display: flex; gap: 4px; align-items: center; padding: 6px 8px; background: #f3f3f3; border-bottom: 1px solid #ddd; }
  .pico-space-chips { display: flex; gap: 4px; align-items: center; min-width: 0; padding: 2px; overflow-x: auto; scrollbar-width: none; }
  .pico-space { flex: none; display: flex; align-items: center; border-radius: 6px; }
  .pico-space-title, .pico-space-close, .pico-space-add { border: 1px solid transparent; background: none; border-radius: 6px; padding: 3px 10px; cursor: pointer; }
  .pico-space-close { padding: 3px 6px; color: #777; }
  .pico-space:has([aria-pressed="true"]) { background: #fff; border: 1px solid #d4d4d4; }
  .pico-space-add { flex: none; border: 1px dashed #bbb; padding: 3px 8px; }
  .pico-drop { outline: 2px dashed #3b6fe0; outline-offset: 1px; }
  .pico-docks { flex: 1; min-height: 0; position: relative; }
  .pico-space-dock { position: absolute; inset: 0; }
  .pico-space-dock[hidden] { display: none; }
  .pico-panel-add, .pico-panel-close { border: 0; background: none; height: 100%; padding: 0 8px; cursor: pointer; color: #555; }
  .pico-panel-close[hidden] { display: none; }
  .pico-tab { height: 100%; overflow: auto; padding: 8px 12px; box-sizing: border-box; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 200px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; box-sizing: border-box; border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 16px rgb(0 0 0 / 0.12); }
  .pico-menu-item { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 5px 8px; border-radius: 4px; cursor: pointer; }
  .pico-menu-item:hover, .pico-menu-item:focus { background: #eef2ff; outline: none; }
  .pico-menu-problem, .pico-menu-notice { margin: 4px 8px; color: #777; max-width: 320px; }
`;

const html = (dockviewCss: string) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>pico</title>
    <style>${dockviewCss}</style>
    <style>${styles}</style>
  </head>
  <body>
    <div id="layout"></div>
    <div id="root"></div>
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
  const dockviewCss = await Bun.file(
    Bun.resolveSync("dockview/dist/styles/dockview.css", desktop),
  ).text();
  await Bun.write(join(out, "index.html"), html(dockviewCss));
  await Bun.write(
    join(out, "package.json"),
    `${JSON.stringify({ name: "@usepico/ui-desktop", type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? join(desktop, "dist") : (Bun.argv[at + 1] ?? join(desktop, "dist")));
}
