import type { Shell } from "@usepico/page-build/shell";
import { wasm, worker } from "@usepico/ui-page/device-db-files";
import { iconStyles } from "@usepico/ui-page/icon-styles";
import { frameFile } from "@usepico/ui/frame";
import { roomMeta } from "./bridge.ts";
import { scheme } from "./launch.ts";
import { windowCode } from "../scripts/window-code.ts";

const contentSecurityPolicy = (id: string) =>
  [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "connect-src 'self' ws://127.0.0.1:*",
    "style-src 'unsafe-inline'",
    "img-src blob:",
    "font-src 'self'",
    `frame-src ${scheme}://pico/${id}/${frameFile}`,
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
  .pico-bar { flex: none; height: var(--pico-strip); display: flex; gap: 4px; align-items: center; padding: 0 calc(10px + var(--pico-room-end, 0px)) 0 calc(16px + var(--pico-room-start, 0px)); user-select: none; }
  [data-title-bar="overlay"] .pico-bar { padding-left: calc(max(16px, env(titlebar-area-x, 16px)) + var(--pico-room-start, 0px)); -webkit-app-region: drag; }
  [data-title-bar="overlay"] :is(.pico-sidebar-toggle, .pico-space-chips, .pico-space-add, .pico-space-more, .pico-connection-line) { -webkit-app-region: no-drag; }
  .pico-spaces { min-width: 0; display: flex; gap: 2px; align-items: center; padding-right: 40px; }
  ${iconStyles}
  .pico-window-icon { flex: none; display: block; }
  .pico-sidebar-toggle, .pico-space-add, .pico-space-more, .pico-panel-add, .pico-panel-close, .pico-space-close { flex: none; display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: calc(var(--radius) - 1px); background: none; color: var(--muted-foreground); cursor: pointer; transition: background-color 0.16s var(--pico-ease), color 0.16s var(--pico-ease), transform 0.16s var(--pico-ease); }
  .pico-sidebar-toggle:hover, .pico-space-add:hover, .pico-space-more:hover, .pico-panel-add:hover, .pico-panel-close:hover, .pico-space-close:hover { background: var(--pico-hover); color: var(--foreground); }
  .pico-sidebar-toggle:active, .pico-space-add:active, .pico-space-more:active, .pico-panel-add:active { transform: scale(0.96); }
  .pico-sidebar-toggle { margin-right: 8px; }
  .pico-space-chips { min-width: 0; display: flex; align-items: center; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .pico-space { position: relative; flex: none; display: flex; align-items: center; height: 28px; font-size: 13px; border-radius: var(--radius); color: var(--muted-foreground); font-weight: 500; transition: background-color 0.16s, color 0.16s; }
  .pico-space:hover { background: var(--pico-hover); color: var(--foreground); }
  .pico-space:has([aria-pressed="true"]) { background: var(--accent); color: var(--foreground); }
  .pico-space:has(.pico-space-close) .pico-space-title { padding-right: 28px; }
  .pico-space-title { height: 100%; padding: 0 12px; border: 0; background: none; border-radius: inherit; color: inherit; cursor: pointer; white-space: nowrap; }
  .pico-space-close { position: absolute; right: 2px; top: 4px; width: 20px; height: 20px; border-radius: calc(var(--radius) - 3px); background: color-mix(in oklab, var(--foreground) 9%, var(--sidebar)); opacity: 0; pointer-events: none; }
  .pico-space-close .pico-window-icon { width: 13px; height: 13px; }
  .pico-space:hover .pico-space-close, .pico-space:has(:focus-visible) .pico-space-close { opacity: 1; pointer-events: auto; }
  .pico-space:has(.pico-space-close) .pico-space-rename { padding-right: 28px; }
  .pico-space-rename { box-sizing: content-box; height: 100%; min-width: 6ch; max-width: 40ch; padding: 0 12px; border: 0; border-radius: inherit; background: none; color: var(--foreground); font: inherit; outline: 2px solid var(--foreground); outline-offset: -2px; }
  .pico-space-add { margin-left: 2px; }
  .pico-space-more { width: 20px; margin-left: -4px; }
  .pico-space-more .pico-icon { width: 14px; height: 14px; }
  .pico-connection { flex: none; display: flex; min-width: 0; max-width: 50%; margin-left: auto; font-size: 12px; color: var(--muted-foreground); }
  .pico-connection-line { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; animation: pico-late 0s linear 1s backwards; }
  @keyframes pico-late { from { visibility: hidden; } to { visibility: visible; } }
  .pico-drop { box-shadow: 0 0 0 2px var(--ring); }
  .pico-empty { height: 100%; overflow: auto; display: flex; scrollbar-width: thin; scrollbar-color: color-mix(in oklab, var(--muted-foreground) 40%, transparent) transparent; }
  .pico-empty[data-pending] { animation: 0s linear 1s backwards pico-late; }
  .pico-blank { box-sizing: border-box; margin: auto; width: 100%; max-width: 760px; padding: 24px 40px 48px; }
  .pico-empty-title { box-sizing: border-box; width: 100%; margin: 0 0 4px; padding: 0; border: 0; outline: 0; background: none; font-size: 40px; line-height: 1.15; font-weight: 500; letter-spacing: -0.03em; text-overflow: ellipsis; }
  .pico-empty-title:hover { color: color-mix(in oklab, var(--foreground) 78%, var(--primary)); }
  .pico-empty-title:focus { caret-color: var(--primary); text-decoration: underline; text-decoration-color: var(--ring); text-decoration-thickness: 2px; text-underline-offset: 7px; }
  .pico-blank-lead { margin: 0 0 28px; color: var(--muted-foreground); font-size: 15px; text-wrap: pretty; }
  .pico-presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 190px)); gap: 12px; margin: 0 -10px 22px; }
  .pico-preset { display: flex; flex-direction: column; justify-content: flex-start; padding: 10px; border: 0; border-radius: 16px; background: none; text-align: left; cursor: pointer; transition: background-color 0.16s, transform 0.16s var(--pico-ease); }
  .pico-preset:is(:hover, :focus-visible) { background: color-mix(in oklab, var(--primary) 10%, var(--background)); }
  .pico-preset:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-preset:active { transform: scale(0.98); }
  .pico-preset-label, .pico-menu-label { display: block; font-weight: 550; font-size: 14px; }
  .pico-preset-note, .pico-menu-note { display: block; color: var(--muted-foreground); font-size: 12.5px; }
  .pico-picture { display: block; position: relative; width: 100%; margin-bottom: 11px; overflow: hidden; border-radius: 9px; background: color-mix(in oklab, var(--sidebar) 82%, var(--background)); box-shadow: inset 0 0 0 1px var(--border); }
  .pico-picture-frame { position: absolute; inset: 6px; }
  .pico-picture-frame > i { position: absolute; display: block; }
  .pico-picture-frame > i::before { content: ""; position: absolute; inset: 1px; border-radius: 4px; }
  .pico-picture-panel::before { background: var(--background); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--muted-foreground) 55%, transparent); }
  .pico-picture-sidebar::before { --line: color-mix(in oklab, var(--muted-foreground) 48%, transparent); background: linear-gradient(var(--line), var(--line)) 14% 18% / 62% 2px no-repeat, linear-gradient(var(--line), var(--line)) 14% 34% / 46% 2px no-repeat, linear-gradient(var(--line), var(--line)) 14% 50% / 54% 2px no-repeat; }
  .pico-preset:is(:hover, :focus-visible) .pico-picture-panel::before { box-shadow: inset 0 0 0 1.4px var(--primary); }
  .pico-empty-actions { display: flex; flex-wrap: wrap; gap: 2px 4px; margin: 0 -9px; }
  .pico-empty-action { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 9px; border: 0; border-radius: 8px; background: none; color: color-mix(in oklab, var(--foreground) 72%, transparent); white-space: nowrap; cursor: pointer; }
  .pico-empty-action:hover { background: var(--pico-hover); color: var(--foreground); }
  .pico-empty-action:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-empty-action .pico-icon { width: 14px; height: 14px; color: var(--muted-foreground); }
  .pico-empty-short { box-sizing: border-box; margin: auto; padding: 20px; display: grid; justify-items: center; gap: 14px; text-align: center; color: var(--muted-foreground); text-wrap: balance; }
  .pico-empty-line { margin: 0; }
  .pico-empty-short .pico-empty-actions { justify-content: center; margin: 0; }
  .pico-outline { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
  .pico-outline-panel { position: absolute; border-radius: var(--pico-panel-radius); background: color-mix(in oklab, var(--primary) 5%, transparent); box-shadow: inset 0 0 0 1.5px var(--primary); animation: pico-fade 0.18s var(--pico-ease); }
  @keyframes pico-fade { from { opacity: 0; } }
  .pico-grow { position: fixed; z-index: 20; pointer-events: none; border-radius: var(--pico-panel-radius); background: var(--background); box-shadow: inset 0 0 0 1px var(--border); }
  .pico-grow-sidebar { background: var(--sidebar); }
  .pico-docks { flex: 1; min-height: 0; position: relative; }
  .pico-space-dock { position: absolute; inset: 0 8px 8px 0; }
  .pico-space-dock.pico-no-sidebar { left: 8px; }
  .pico-space-dock[hidden] { display: block; visibility: hidden; clip-path: inset(100%); }
  .pico-space-dock[hidden] :is(:popover-open, :modal) { display: none !important; transition: none !important; }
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
  .pico-docks .dv-default-tab-action .pico-icon { width: 13px; height: 13px; margin: 0 2.1667px 2.1667px 0; overflow: visible; opacity: 0; transition: opacity 0.16s; }
  .pico-docks .dv-tab:hover .dv-default-tab-action .pico-icon, .pico-docks .dv-tab:focus-visible .dv-default-tab-action .pico-icon, .pico-docks .dv-tab:has(:focus-visible) .dv-default-tab-action .pico-icon { opacity: 1; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action { visibility: visible; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action .pico-icon { transition: none; }
  .pico-docks .dv-default-tab[data-unsaved] .dv-default-tab-action::after { content: ""; position: absolute; inset: 0; margin: auto; box-sizing: border-box; width: 8px; height: 8px; border: 4px solid; border-radius: 50%; }
  .pico-docks .dv-tab:is(:hover, :focus-visible, :has(:focus-visible)) .dv-default-tab[data-unsaved] .dv-default-tab-action::after { display: none; }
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
  .pico-sidebar-name .pico-window-icon { width: 14px; height: 14px; color: var(--muted-foreground); }
  .pico-tab { height: 100%; overflow: auto; padding: 8px 12px; }
  :is(.pico-sidebar-head *, .pico-menu *, .pico-panel-add, .pico-panel-close):focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-bar *:focus-visible { outline: 2px solid var(--foreground); outline-offset: -2px; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 5px; min-width: 200px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; background: var(--popover); color: var(--popover-foreground); border: 0; border-radius: var(--pico-panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px var(--shadow); }
  .pico-menu:popover-open { animation: pico-pop 0.16s var(--pico-ease); }
  @keyframes pico-pop { from { opacity: 0; scale: 0.97; } }
  .pico-menu-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; text-align: left; border: 0; background: none; min-height: 32px; padding: 6px 9px; line-height: 20px; border-radius: var(--radius); cursor: pointer; }
  .pico-menu-item .pico-window-icon { width: 14px; height: 14px; }

  .pico-menu-item:has(.pico-picture) { justify-content: flex-start; gap: 12px; }
  .pico-menu-item .pico-picture { width: 84px; flex: none; margin: 0; border-radius: 6px; }
  .pico-menu-item .pico-picture-frame { inset: 4px; }
  .pico-menu-text { display: grid; }
  .pico-menu-item:is(:hover, :focus) { background: var(--pico-hover); }
  .pico-menu-item[aria-disabled="true"] { opacity: 0.45; cursor: default; }
  .pico-menu-item[aria-disabled="true"]:hover:not(:focus) { background: none; }
  .pico-menu-separator { height: 1px; margin: 5px 8px; border: 0; background: color-mix(in oklab, var(--foreground) 9%, transparent); }
  .pico-menu-problem, .pico-menu-notice, .pico-menu-empty { margin: 4px 8px; max-width: 320px; font-size: 12px; }
  .pico-menu-notice, .pico-menu-empty { color: var(--muted-foreground); }
  .pico-menu-problem { color: var(--destructive); }
  .pico-notice { position: fixed; left: 50%; bottom: 118px; translate: -50% 0; z-index: 10; box-sizing: border-box; display: flex; align-items: center; gap: 10px; min-height: 44px; max-width: calc(100vw - 32px); padding: 5px 5px 5px 14px; font-size: 13px; white-space: nowrap; background: var(--popover); color: var(--popover-foreground); border-radius: var(--pico-panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px var(--shadow); animation: pico-pop 0.16s var(--pico-ease); }
  .pico-notice[hidden] { display: none; }
  .pico-notice-text { overflow: hidden; text-overflow: ellipsis; }
  .pico-notice-button { flex: none; min-height: 32px; padding: 6px 12px; border: 0; border-radius: var(--radius); background: none; color: inherit; font: inherit; font-weight: 500; cursor: pointer; }
  .pico-notice-button:hover { background: var(--pico-hover); }
  .pico-notice-button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-recent { position: fixed; inset: 0; z-index: 30; display: flex; justify-content: center; align-items: flex-start; padding-top: 16vh; pointer-events: none; }
  .pico-recent[hidden] { display: none; }
  .pico-recent-card { box-sizing: border-box; display: flex; flex-direction: column; width: 440px; max-width: calc(100vw - 48px); max-height: calc(84vh - 24px); padding: 5px; background: var(--popover); color: var(--popover-foreground); border-radius: var(--pico-panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px var(--shadow); animation: pico-pop 0.16s var(--pico-ease); }
  .pico-recent-title { flex: none; margin: 0; padding: 6px 9px 4px; font-size: 12px; color: var(--muted-foreground); }
  .pico-recent-rows { min-height: 0; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
  .pico-recent-row { box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; padding: 6px 9px; line-height: 20px; border-radius: var(--radius); color: var(--muted-foreground); }
  .pico-recent-row[aria-selected="true"] { background: var(--accent); color: var(--foreground); }
  .pico-recent-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pico-recent-space { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--muted-foreground); }
  .pico-visually-hidden { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
  @media (prefers-reduced-motion: reduce) { :is(.pico-bar, .pico-sidebar-head, .pico-menu, .pico-notice, .pico-recent-card, .pico-preset, .pico-outline-panel, .pico-docks .dv-tabs-and-actions-container, .pico-docks .dv-sash), :is(.pico-bar, .pico-sidebar-head, .pico-menu, .pico-docks .dv-tabs-and-actions-container) * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; } }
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

const frameFileSource = Bun.resolveSync("@usepico/ui/frame.html", here);

const dockviewCss = Bun.resolveSync("dockview/dist/styles/dockview.css", here);

// The page is at /index.html and its files under /<id>/, so a window that reloads gets the page of the
// last start, and one that does not goes on loading the files of its own.
export default {
  page: `${here}/page/page.ts`,
  worker,
  files: {
    "wa-sqlite.wasm": wasm,
    [frameFile]: frameFileSource,
    "onest.woff2": onest,
    "onest-LICENSE.txt": onestLicence,
    "geist-mono.woff2": geistMono,
    "geist-mono-LICENSE.txt": geistMonoLicence,
  },
  code: await windowCode(),
  html: async (content) => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(content.id)}" />
    <meta name="${roomMeta}" content="start end" />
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
