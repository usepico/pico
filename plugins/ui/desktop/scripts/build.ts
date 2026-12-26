// Builds the desktop app into one directory that `electron <dir>` runs: main.js for Electron's main
// process, preload.cjs for what the window's page may ask of it, and index.html, page.js, effect/,
// worker.js and wa-sqlite.wasm for the window.
// Usage: bun plugins/ui/desktop/scripts/build.ts [--out <dir>]
import { join } from "node:path";
import { buildDeviceDb } from "@usepico/ui-page/build";
import { buildSharedEffect, effectOfTheWindow } from "@usepico/ui-page/shared-effect";

const desktop = join(import.meta.dirname, "..");

const contentSecurityPolicy = (importMap: string) =>
  [
    "default-src 'none'",
    // Plugin bundles are imported from blob: URLs. Only code already running in the window can make
    // one, and every module the window imports itself is checked against its sha256 first.
    `script-src 'self' 'wasm-unsafe-eval' blob: ${importMap}`,
    "worker-src 'self'",
    "connect-src 'self' ws://127.0.0.1:*",
    "style-src 'unsafe-inline'",
    "img-src blob:",
  ].join("; ");

const styles = `
  :root { color-scheme: light dark; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body { font: 13px/1.5 var(--font-sans); background: var(--background); color: var(--foreground); display: flex; flex-direction: column; }
  button, input, textarea { font: inherit; color: inherit; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  #root { border-top: 1px solid var(--border); padding: 2px 8px; font-size: 12px; color: var(--muted-foreground); background: var(--muted); }
  #root main, #root section { display: flex; gap: 12px; align-items: center; }
  #root p { margin: 0; }
  #root button { border: 1px solid var(--border); border-radius: calc(var(--radius) - 2px); background: var(--background); padding: 0 6px; cursor: pointer; }
  #root [role="alert"] { color: var(--destructive); }
  .pico-bar { display: flex; gap: 4px; align-items: center; padding: 6px 8px; background: var(--muted); border-bottom: 1px solid var(--border); }
  .pico-spaces { flex: 1; min-width: 0; display: flex; gap: 4px; align-items: center; }
  .pico-sidebar-toggle { flex: none; display: flex; padding: 6px; border: 0; background: none; border-radius: calc(var(--radius) - 2px); color: var(--muted-foreground); cursor: pointer; }
  .pico-sidebar-toggle[hidden] { display: none; }
  .pico-sidebar-toggle:hover, .pico-sidebar-toggle[aria-pressed="true"] { color: var(--foreground); }
  .pico-sidebar-toggle::before { content: ""; width: 16px; height: 13px; box-sizing: border-box; border: 1.5px solid; border-radius: 3px; background: linear-gradient(currentColor, currentColor) 3px 0 / 1.5px 100% no-repeat; }
  .pico-sidebar { height: 100%; display: flex; flex-direction: column; }
  .pico-sidebar[hidden] { display: none; }
  .pico-sidebar > .pico-tab { flex: 1; min-height: 0; }
  .pico-sidebar-name { flex: none; position: relative; box-sizing: border-box; height: var(--dv-tabs-and-actions-container-height); padding: 0 28px 0 12px; border: 0; border-bottom: 1px solid var(--border); background: var(--muted); text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
  .pico-sidebar-name::after { content: ""; position: absolute; right: 14px; top: calc(50% - 5px); width: 5px; height: 5px; border: solid var(--muted-foreground); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  .pico-space-chips { display: flex; gap: 4px; align-items: center; min-width: 0; padding: 2px; overflow-x: auto; scrollbar-width: none; }
  .pico-space { flex: none; display: flex; align-items: center; border: 1px solid transparent; border-radius: calc(var(--radius) - 2px); color: var(--muted-foreground); }
  .pico-space-title, .pico-space-close, .pico-space-add { border: 1px solid transparent; background: none; border-radius: calc(var(--radius) - 2px); padding: 3px 10px; cursor: pointer; }
  .pico-space-title:hover, .pico-space-close:hover, .pico-space-add:hover { color: var(--foreground); }
  .pico-space-close { padding: 3px 6px; }
  .pico-space:has([aria-pressed="true"]) { background: var(--background); border-color: var(--border); color: var(--foreground); }
  .pico-space-add { flex: none; border: 1px dashed var(--border); padding: 3px 8px; color: var(--muted-foreground); }
  .pico-drop { outline: 2px dashed var(--ring); outline-offset: 1px; }
  .pico-docks { flex: 1; min-height: 0; position: relative; }
  .pico-docks .dockview-theme-light {
    color-scheme: inherit;
    --dv-group-view-background-color: var(--background);
    --dv-tabs-and-actions-container-background-color: var(--muted);
    --dv-activegroup-visiblepanel-tab-background-color: var(--background);
    --dv-activegroup-hiddenpanel-tab-background-color: var(--muted);
    --dv-inactivegroup-visiblepanel-tab-background-color: var(--background);
    --dv-inactivegroup-hiddenpanel-tab-background-color: var(--muted);
    --dv-tab-divider-color: var(--border);
    --dv-activegroup-visiblepanel-tab-color: var(--foreground);
    --dv-activegroup-hiddenpanel-tab-color: var(--muted-foreground);
    --dv-inactivegroup-visiblepanel-tab-color: var(--muted-foreground);
    --dv-inactivegroup-hiddenpanel-tab-color: var(--muted-foreground);
    --dv-separator-border: var(--border);
    --dv-paneview-header-border-color: var(--border);
    --dv-paneview-active-outline-color: var(--ring);
    --dv-tabs-container-scrollbar-color: var(--muted-foreground);
    --dv-scrollbar-background-color: color-mix(in oklab, var(--foreground) 25%, transparent);
    --dv-icon-hover-background-color: color-mix(in oklab, var(--foreground) 10%, transparent);
    --dv-drag-over-background-color: color-mix(in oklab, var(--primary) 20%, transparent);
    --dv-edge-dock-indicator-color: var(--primary);
    --dv-floating-border: 1px solid var(--border);
    --dv-floating-box-shadow: 0 8px 32px color-mix(in oklab, var(--foreground) 12%, transparent);
  }
  .pico-docks .dv-groupview.dv-active-group > .dv-tabs-and-actions-container .dv-tab.dv-active-tab { box-shadow: inset 0 -2px var(--primary); }
  .pico-docks .dv-tab { max-width: 220px; }
  .pico-docks .dv-default-tab-content { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .pico-docks .dv-tabs-and-actions-container { border-bottom: 1px solid var(--border); box-sizing: border-box; }
  .pico-docks .dv-view:not(.visible) + .dv-view::before { content: none; }
  .pico-space-dock { position: absolute; inset: 0; }
  .pico-space-dock[hidden] { display: none; }
  .pico-panel-add, .pico-panel-close { border: 0; background: none; height: 100%; padding: 0 8px; cursor: pointer; color: var(--muted-foreground); }
  .pico-panel-add:hover, .pico-panel-close:hover { color: var(--foreground); }
  .pico-panel-close[hidden] { display: none; }
  .pico-tab { height: 100%; overflow: auto; padding: 8px 12px; box-sizing: border-box; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 200px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; box-sizing: border-box; background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: 0 4px 16px color-mix(in oklab, var(--foreground) 12%, transparent); }
  .pico-menu-item { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 5px 8px; border-radius: calc(var(--radius) - 2px); cursor: pointer; }
  .pico-menu-item:hover, .pico-menu-item:focus { background: var(--accent); color: var(--accent-foreground); outline: none; }
  .pico-menu-item[role="menuitemradio"] { position: relative; padding-left: 26px; }
  .pico-menu-item[aria-checked="true"]::before { content: "✓"; position: absolute; left: 9px; }
  .pico-menu-problem, .pico-menu-notice, .pico-menu-empty { margin: 4px 8px; max-width: 320px; font-size: 12px; }
  .pico-menu-notice, .pico-menu-empty { color: var(--muted-foreground); }
  .pico-menu-problem { color: var(--destructive); }
`;

type SharedEffect = Awaited<ReturnType<typeof buildSharedEffect>>;

const html = (dockviewCss: string, effect: SharedEffect) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(effect.csp)}" />
    <title>pico</title>
    <style>${dockviewCss}</style>
    <style>${styles}</style>
  </head>
  <body>
    <div id="layout"></div>
    <div id="root"></div>
    ${effect.tag}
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
  // Electron loads the preload script of a sandboxed page only as CommonJS.
  await built({
    entrypoints: [join(desktop, "src/main/preload.ts")],
    outdir: out,
    target: "browser",
    format: "cjs",
    external: ["electron"],
    naming: "preload.cjs",
  });
  await built({
    entrypoints: [join(desktop, "src/page/page.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "page.js",
    minify: true,
    plugins: [effectOfTheWindow(desktop)],
  });
  await buildDeviceDb(out);
  const dockviewCss = await Bun.file(
    Bun.resolveSync("dockview/dist/styles/dockview.css", desktop),
  ).text();
  await Bun.write(join(out, "index.html"), html(dockviewCss, await buildSharedEffect(out)));
  await Bun.write(
    join(out, "package.json"),
    `${JSON.stringify({ name: "@usepico/ui-desktop", type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? join(desktop, "dist") : (Bun.argv[at + 1] ?? join(desktop, "dist")));
}
