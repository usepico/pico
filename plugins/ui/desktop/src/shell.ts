import type { Shell } from "@usepico/page-build/shell";
import { wasm, worker } from "@usepico/ui-page/device-db-files";

const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self' ws://127.0.0.1:*",
  "style-src 'unsafe-inline'",
  "img-src blob:",
  "font-src 'self'",
].join("; ");

const styles = (id: string) => `
  @font-face { font-family: "Onest"; src: url("/${id}/onest.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
  @font-face { font-family: "Geist Mono"; src: url("/${id}/geist-mono.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }
  :root { color-scheme: light dark; --pico-hover: color-mix(in oklab, var(--foreground) 5%, transparent); --pico-panel-radius: calc(var(--radius) + 4px); --pico-ease: cubic-bezier(0.32, 0.72, 0, 1); --pico-strip: 44px; }
  :is(.pico-bar, .pico-sidebar-head, .pico-menu, .pico-tab), :is(.pico-bar, .pico-sidebar-head, .pico-menu) * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body { font: 13.5px/1.5 var(--font-sans); -webkit-font-smoothing: antialiased; font-variant-ligatures: none; background: var(--sidebar); color: var(--foreground); display: flex; flex-direction: column; }
  button, input, textarea { font: inherit; color: inherit; }
  :is(.pico-sidebar-toggle, .pico-panel-close)[hidden] { display: none; }
  #layout { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .pico-failure { margin: 16px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--destructive); }
  .pico-bar-end { margin-right: -2px; }
  .pico-bar-end .pico-tab { padding: 0; }
  .pico-bar { flex: none; height: var(--pico-strip); display: flex; gap: 4px; align-items: center; padding: 0 10px 0 16px; user-select: none; }
  [data-title-bar="overlay"] .pico-bar { padding-left: max(16px, env(titlebar-area-x, 16px)); -webkit-app-region: drag; }
  [data-title-bar="overlay"] :is(.pico-sidebar-toggle, .pico-space-chips, .pico-space-add, .pico-connection-line) { -webkit-app-region: no-drag; }
  .pico-spaces { min-width: 0; display: flex; gap: 2px; align-items: center; padding-right: 40px; }
  .pico-icon { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; display: block; }
  .pico-sidebar-toggle, .pico-space-add, .pico-panel-add, .pico-panel-close, .pico-space-close { flex: none; display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: calc(var(--radius) - 1px); background: none; color: var(--muted-foreground); cursor: pointer; transition: background-color 0.16s var(--pico-ease), color 0.16s var(--pico-ease), transform 0.16s var(--pico-ease); }
  .pico-sidebar-toggle:hover, .pico-space-add:hover, .pico-panel-add:hover, .pico-panel-close:hover, .pico-space-close:hover { background: var(--pico-hover); color: var(--foreground); }
  .pico-sidebar-toggle:active, .pico-space-add:active, .pico-panel-add:active { transform: scale(0.96); }
  .pico-sidebar-toggle { margin-right: 8px; }
  .pico-space-chips { min-width: 0; display: flex; align-items: center; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .pico-space { position: relative; flex: none; display: flex; align-items: center; height: 28px; font-size: 13px; border-radius: var(--radius); color: var(--muted-foreground); font-weight: 500; transition: background-color 0.16s, color 0.16s; }
  .pico-space:hover { background: var(--pico-hover); color: var(--foreground); }
  .pico-space:has([aria-pressed="true"]) { background: var(--accent); color: var(--foreground); }
  .pico-space:has(.pico-space-close) .pico-space-title { padding-right: 28px; }
  .pico-space-title { height: 100%; padding: 0 12px; border: 0; background: none; border-radius: inherit; color: inherit; cursor: pointer; white-space: nowrap; }
  .pico-space-close { position: absolute; right: 2px; top: 4px; width: 20px; height: 20px; border-radius: calc(var(--radius) - 3px); background: color-mix(in oklab, var(--foreground) 9%, var(--sidebar)); opacity: 0; pointer-events: none; }
  .pico-space-close .pico-icon { width: 13px; height: 13px; }
  .pico-space:hover .pico-space-close, .pico-space:has(:focus-visible) .pico-space-close { opacity: 1; pointer-events: auto; }
  .pico-space:has(.pico-space-close) .pico-space-rename { padding-right: 28px; }
  .pico-space-rename { box-sizing: content-box; height: 100%; min-width: 6ch; max-width: 40ch; padding: 0 12px; border: 0; border-radius: inherit; background: none; color: var(--foreground); font: inherit; outline: 2px solid var(--foreground); outline-offset: -2px; }
  .pico-space-add { margin-left: 2px; }
  .pico-connection { flex: none; display: flex; min-width: 0; max-width: 50%; margin-left: auto; font-size: 12px; color: var(--muted-foreground); }
  .pico-connection-line { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; animation: pico-late 0s linear 1s backwards; }
  @keyframes pico-late { from { visibility: hidden; } to { visibility: visible; } }
  .pico-drop { box-shadow: 0 0 0 2px var(--ring); }
  .pico-docks { flex: 1; min-height: 0; position: relative; }
  .pico-space-dock { position: absolute; inset: 0 8px 8px 0; }
  .pico-space-dock.pico-no-sidebar { left: 8px; }
  .pico-space-dock[hidden] { display: none; }
  .pico-docks .dockview-theme-light {
    color-scheme: inherit;
    --dv-group-view-background-color: var(--background);
    --dv-tabs-and-actions-container-background-color: transparent;
    --dv-tabs-and-actions-container-height: var(--pico-strip);
    --dv-tabs-and-actions-container-font-size: 13px;
    --dv-activegroup-visiblepanel-tab-background-color: var(--accent);
    --dv-activegroup-hiddenpanel-tab-background-color: transparent;
    --dv-inactivegroup-visiblepanel-tab-background-color: var(--accent);
    --dv-inactivegroup-hiddenpanel-tab-background-color: transparent;
    --dv-tab-divider-color: transparent;
    --dv-activegroup-visiblepanel-tab-color: var(--foreground);
    --dv-activegroup-hiddenpanel-tab-color: var(--muted-foreground);
    --dv-inactivegroup-visiblepanel-tab-color: var(--foreground);
    --dv-inactivegroup-hiddenpanel-tab-color: var(--muted-foreground);
    --dv-separator-border: transparent;
    --dv-paneview-header-border-color: var(--border);
    --dv-paneview-active-outline-color: var(--ring);
    --dv-tabs-container-scrollbar-color: var(--muted-foreground);
    --dv-scrollbar-background-color: color-mix(in oklab, var(--foreground) 25%, transparent);
    --dv-icon-hover-background-color: var(--pico-hover);
    --dv-drag-over-background-color: color-mix(in oklab, var(--ring) 16%, transparent);
    --dv-drag-over-border-color: var(--ring);
    --dv-drag-over-border: 1.5px solid var(--ring);
    --dv-edge-dock-indicator-color: var(--ring);
    --dv-sash-color: transparent;
    --dv-active-sash-color: var(--ring);
    --dv-active-sash-transition-duration: 0.16s;
    --dv-active-sash-transition-delay: 0.08s;
    --dv-border-radius: var(--pico-panel-radius);
    --dv-floating-border: 1px solid var(--border);
  }
  .pico-docks .dv-dockview, .pico-docks .dv-grid-view, .pico-docks .dv-branch-node { background: transparent; }
  .pico-docks .dv-split-view-container, .pico-docks .dv-split-view-container .dv-view-container .dv-view { overflow: visible; }
  .pico-docks .dv-groupview { background: var(--background); border-radius: var(--pico-panel-radius); overflow: hidden; box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.06), transparent), 0 1px 3px light-dark(rgb(20 20 40 / 0.06), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.05)); }
  .pico-docks .dv-groupview.dv-edge-group, .pico-docks .dv-groupview.dv-edge-group .dv-content-container { background: transparent; box-shadow: none; border-radius: 0; }
  .pico-docks .dv-tabs-and-actions-container { padding: 0 8px; height: var(--pico-strip); border: 0; }
  .pico-docks .dv-tabs-container { gap: 2px; align-items: center; }
  .pico-docks .dv-tab { flex: 0 1 auto; min-width: 44px; height: 30px; max-width: 220px; padding: 0 10px; border-radius: var(--radius); font-size: 13px; transition: color 0.16s, background-color 0.16s; }
  .pico-docks .dv-tab.dv-active-tab { flex-shrink: 0.15; }
  .pico-docks .dv-groupview:not(.dv-active-group) { --dv-inactivegroup-visiblepanel-tab-color: color-mix(in oklab, var(--foreground) 60%, var(--muted-foreground)); }
  .pico-docks .dv-tab:hover:not(.dv-active-tab) { background: var(--pico-hover); color: var(--foreground); }
  .pico-docks .dv-single-tab { --dv-activegroup-visiblepanel-tab-background-color: transparent; --dv-inactivegroup-visiblepanel-tab-background-color: transparent; }
  .pico-docks .dv-single-tab .dv-tab { max-width: 100%; font-weight: 500; }
  .pico-docks .dv-scrollable, .pico-docks .dv-tabs-container { min-width: 0; }
  .pico-docks .dv-tab:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-docks .dv-default-tab { gap: 7px; }
  .pico-docks .dv-default-tab-content { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .pico-docks .dv-default-tab-action { position: relative; width: 20px; height: 20px; margin-right: -4px; display: grid; place-items: center; border-radius: calc(var(--radius) - 3px); }
  .pico-docks .dv-default-tab-action .dv-svg { width: 15.1667px; height: 15.1667px; overflow: visible; opacity: 0; transition: opacity 0.16s; }
  .pico-docks .dv-tab:hover .dv-default-tab-action .dv-svg, .pico-docks .dv-tab:focus-visible .dv-default-tab-action .dv-svg, .pico-docks .dv-tab:has(:focus-visible) .dv-default-tab-action .dv-svg { opacity: 1; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action { visibility: visible; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action .dv-svg { transition: none; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action::after { content: ""; position: absolute; inset: 0; margin: auto; box-sizing: border-box; width: 8px; height: 8px; border: 4px solid; border-radius: 50%; }
  .pico-docks .dv-tab:is(:hover, :focus-visible, :has(:focus-visible)) .dv-default-tab[data-unsaved] .dv-default-tab-action::after { display: none; }
  .pico-docks .dv-default-tab-action .dv-svg path { d: path("M18 6 6 18M6 6l12 12"); fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .pico-docks .dv-view:not(.visible) + .dv-view::before { content: none; }
  .pico-docks .dv-drop-target-anchor { border-radius: var(--pico-panel-radius); }
  .pico-docks .dv-drop-target-dropzone { border-radius: var(--pico-panel-radius); overflow: hidden; }
  .pico-docks .dv-sash { box-sizing: border-box; background-clip: content-box; border-radius: 2px; }
  .pico-docks .dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash { padding: 0 1px; translate: 2px 0; }
  .pico-docks .dv-split-view-container.dv-vertical > .dv-sash-container > .dv-sash { padding: 1px 0; translate: 0 2px; }
  .pico-docks .dv-left-actions-container, .pico-docks .dv-right-actions-container { display: flex; align-items: center; height: 100%; }
  .pico-docks .dv-right-actions-container { position: relative; }
  .pico-panel-add { margin-left: 4px; }
  .pico-panel-close { opacity: 0; pointer-events: none; }
  .pico-docks .dv-tabs-and-actions-container:hover .pico-panel-close, .pico-panel-close:focus-visible { opacity: 1; pointer-events: auto; }
  .pico-sidebar { height: 100%; display: flex; flex-direction: column; }
  .pico-sidebar[hidden] { display: none; }
  .pico-sidebar > .pico-tab { flex: 1; min-height: 0; }
  .pico-sidebar-head { flex: none; height: var(--pico-strip); display: flex; align-items: center; padding: 0 8px; min-width: 0; }
  .pico-sidebar-name { display: flex; align-items: center; gap: 5px; max-width: 100%; height: 30px; padding: 0 9px; margin: 0; border: 0; border-radius: var(--radius); background: none; font: inherit; font-weight: 600; text-align: left; white-space: nowrap; }
  button.pico-sidebar-name { cursor: pointer; transition: background-color 0.16s; }
  button.pico-sidebar-name:hover, button.pico-sidebar-name[aria-expanded="true"] { background: var(--pico-hover); }
  .pico-sidebar-name > span { overflow: hidden; text-overflow: ellipsis; }
  .pico-sidebar-name .pico-icon { width: 14px; height: 14px; color: var(--muted-foreground); }
  .pico-tab { height: 100%; overflow: auto; padding: 8px 12px; }
  :is(.pico-sidebar-head *, .pico-menu *, .pico-panel-add, .pico-panel-close):focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-bar *:focus-visible { outline: 2px solid var(--foreground); outline-offset: -2px; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 5px; min-width: 200px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; background: var(--popover); color: var(--popover-foreground); border: 0; border-radius: var(--pico-panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px light-dark(rgb(20 20 40 / 0.24), transparent), 0 18px 48px -10px light-dark(transparent, rgb(0 0 0 / 0.75)); }
  .pico-menu:popover-open { animation: pico-pop 0.16s var(--pico-ease); }
  @keyframes pico-pop { from { opacity: 0; scale: 0.97; } }
  .pico-menu-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; text-align: left; border: 0; background: none; min-height: 32px; padding: 6px 9px; line-height: 20px; border-radius: var(--radius); cursor: pointer; }
  .pico-menu-item .pico-icon { width: 14px; height: 14px; }
  .pico-menu-item:is(:hover, :focus) { background: var(--pico-hover); }
  .pico-menu-item[aria-disabled="true"] { opacity: 0.45; cursor: default; }
  .pico-menu-item[aria-disabled="true"]:hover:not(:focus) { background: none; }
  .pico-menu-separator { height: 1px; margin: 5px 8px; border: 0; background: color-mix(in oklab, var(--foreground) 9%, transparent); }
  .pico-menu-problem, .pico-menu-notice, .pico-menu-empty { margin: 4px 8px; max-width: 320px; font-size: 12px; }
  .pico-menu-notice, .pico-menu-empty { color: var(--muted-foreground); }
  .pico-menu-problem { color: var(--destructive); }
  .pico-notice { position: fixed; left: 50%; bottom: 118px; translate: -50% 0; z-index: 10; box-sizing: border-box; display: flex; align-items: center; gap: 10px; min-height: 44px; max-width: calc(100vw - 32px); padding: 5px 5px 5px 14px; font-size: 13px; white-space: nowrap; background: var(--popover); color: var(--popover-foreground); border-radius: var(--pico-panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px light-dark(rgb(20 20 40 / 0.24), transparent), 0 18px 48px -10px light-dark(transparent, rgb(0 0 0 / 0.75)); animation: pico-pop 0.16s var(--pico-ease); }
  .pico-notice[hidden] { display: none; }
  .pico-notice-text { overflow: hidden; text-overflow: ellipsis; }
  .pico-notice-button { flex: none; min-height: 32px; padding: 6px 12px; border: 0; border-radius: var(--radius); background: none; color: inherit; font: inherit; font-weight: 500; cursor: pointer; }
  .pico-notice-button:hover { background: var(--pico-hover); }
  .pico-notice-button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  @media (prefers-reduced-motion: reduce) { :is(.pico-bar, .pico-sidebar-head, .pico-menu, .pico-notice, .pico-docks .dv-tabs-and-actions-container, .pico-docks .dv-sash), :is(.pico-bar, .pico-sidebar-head, .pico-menu, .pico-docks .dv-tabs-and-actions-container) * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; } }
`;

const here = import.meta.dirname;

const onest = Bun.resolveSync(
  "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2",
  here,
);
const onestLicence = Bun.resolveSync("@fontsource-variable/onest/LICENSE", here);
const geistMono = Bun.resolveSync(
  "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
  here,
);
const geistMonoLicence = Bun.resolveSync("@fontsource-variable/geist-mono/LICENSE", here);

const dockviewCss = Bun.resolveSync("dockview/dist/styles/dockview.css", here);

// The page is at /index.html and its files under /<id>/, so a window that reloads gets the page of the
// last start, and one that does not goes on loading the files of its own.
export default {
  page: `${here}/page/page.ts`,
  worker,
  files: {
    "wa-sqlite.wasm": wasm,
    "onest.woff2": onest,
    "onest-LICENSE.txt": onestLicence,
    "geist-mono.woff2": geistMono,
    "geist-mono-LICENSE.txt": geistMonoLicence,
  },
  html: async (content) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>pico</title>
    <style>${await Bun.file(dockviewCss).text()}</style>
    <style>${styles(content.id)}</style>
${content.plugins.map(({ entry }) => `    <link rel="modulepreload" href="/${content.id}/${entry}" />\n`).join("")}  </head>
  <body>
    <div id="layout"></div>
    <div id="root" class="pico-connection" role="status"></div>
    <script type="application/json" id="content">${JSON.stringify(content).replaceAll("<", "\\u003c")}</script>
    <script type="module" src="/${content.id}/page.js"></script>
  </body>
</html>
`,
} satisfies Shell;
