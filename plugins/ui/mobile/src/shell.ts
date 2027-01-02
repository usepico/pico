import type { Shell } from "@usepico/page-build/shell";
import { wasm, worker } from "@usepico/ui-page/device-db-files";
import { iconStyles } from "@usepico/ui-page/icon-styles";
import { frameFile } from "@usepico/ui/frame";
import { barRoom } from "./bar-geometry.ts";

// A pico on this machine or a relay, which may be on any host, and nothing else.
export const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss:",
  "style-src 'unsafe-inline'",
  "img-src blob:",
].join("; ");

// The page pico builds also frames the one file that runs the pages of html files, which sits at the root of the app's origin.
const pagePolicy = [contentSecurityPolicy, `frame-src app://pico/${frameFile}`].join("; ");

export const styles = `
  :root { color-scheme: light dark; --pico-bar-height: ${barRoom}; }
  html, body { height: 100%; margin: 0; overflow: hidden; -webkit-text-size-adjust: 100%; }
  body { font: 16px/1.5 var(--font-sans); background: var(--background); color: var(--foreground); display: flex; flex-direction: column; }
  button, input, textarea { font: inherit; color: inherit; }
  #bar { flex: none; position: relative; z-index: 1; display: flex; align-items: center; min-height: 44px; padding: env(safe-area-inset-top) max(4px, env(safe-area-inset-right)) 0 max(4px, env(safe-area-inset-left)); background: var(--background); border-bottom: 1px solid var(--border); }
  .pico-bar-button { width: 44px; height: 44px; padding: 10px; border: 0; background: none; color: var(--primary); }
  .pico-bar-button[hidden] { display: none; }
  .pico-bar-button:active { opacity: 0.4; }
  .pico-bar-button[aria-label^="Back"] { position: relative; }
  .pico-back-count { position: absolute; top: 3px; right: -2px; min-width: 16px; height: 16px; box-sizing: border-box; padding: 0 4px; border-radius: 8px; background: var(--primary); color: var(--primary-foreground); font-size: 11px; font-weight: 650; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; pointer-events: none; }
  .pico-back-count[hidden] { display: none; }
  .pico-bar-button svg { display: block; width: 24px; height: 24px; }${iconStyles}
  .pico-bar-text { width: auto; min-width: 44px; padding: 0 10px; }
  .pico-bar-title:has(+ [hidden]) { margin-right: 44px; }
  .pico-bar-title { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-align: center; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 600; }
  .pico-bar-dot { display: none; }
  .pico-bar-title[data-unsaved] { display: grid; grid-template-columns: minmax(14px, 1fr) auto minmax(14px, 1fr); align-items: center; }
  .pico-bar-title[data-unsaved] .pico-bar-name { grid-column: 2; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .pico-bar-title[data-unsaved] .pico-bar-dot { grid-column: 3; display: block; box-sizing: border-box; width: 8px; height: 8px; margin-left: 6px; border: 4px solid; border-radius: 50%; }
  .pico-bar-host { display: flex; align-items: center; justify-content: center; gap: 5px; min-width: 0; font-size: 12px; font-weight: 400; line-height: 1.3; color: var(--muted-foreground); }
  .pico-bar-host[hidden] { display: none; }
  .pico-bar-title[data-unsaved] .pico-bar-host { grid-column: 1 / -1; }
  #status { flex: none; }
  .pico-status { padding: 6px max(16px, env(safe-area-inset-right)) 6px max(16px, env(safe-area-inset-left)); background: var(--muted); border-bottom: 1px solid var(--border); color: var(--muted-foreground); font-size: 13px; line-height: 1.4; }
  .pico-status p { margin: 0; overflow-wrap: anywhere; }
  .pico-status [role="status"] { color: var(--foreground); font-weight: 500; }
  .pico-status button { min-height: 44px; margin: 4px 8px 4px 0; padding: 0 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); color: var(--foreground); }
  #pages { flex: 1; min-height: 0; position: relative; overflow: hidden; }
  .pico-tab { position: absolute; inset: 0; box-sizing: border-box; overflow: auto; background: var(--background); box-shadow: 0 0 24px rgb(0 0 0 / 0.16); padding: 12px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  .pico-tab.pico-barred { --pico-bar-room: var(--pico-bar-height); }
  .pico-tab.pico-barred::after { content: ""; position: fixed; left: 0; right: 0; bottom: 0; height: calc(var(--pico-bar-height) + 16px); pointer-events: none; background: linear-gradient(to bottom, transparent, var(--background) 70%); }
  .pico-covered:not(.pico-under) { visibility: hidden; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 240px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; box-sizing: border-box; background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: 0 8px 32px var(--shadow); }
  .pico-menu-item { display: block; width: 100%; min-height: 44px; text-align: left; border: 0; background: none; padding: 8px 12px; border-radius: calc(var(--radius) - 2px); }
  .pico-menu-item:active { background: var(--accent); color: var(--accent-foreground); }
  .pico-menu-item:focus { outline: none; }
  .pico-menu-item:focus-visible { background: var(--accent); color: var(--accent-foreground); }
  .pico-menu-problem, .pico-menu-notice, .pico-menu-empty { margin: 8px 12px; max-width: 320px; font-size: 13px; overflow-wrap: anywhere; }
  .pico-menu-notice, .pico-menu-empty { color: var(--muted-foreground); }
  .pico-menu-problem { color: var(--destructive); }
`;

export const viewport = "width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover";

// The page pico builds for the phone. Its files are named relative to index.html, since the app serves
// the directory of a page it has stored as the root of its origin.
export default {
  page: `${import.meta.dirname}/page/page.ts`,
  worker,
  files: {
    "wa-sqlite.wasm": wasm,
    [frameFile]: Bun.resolveSync("@usepico/ui/frame.html", import.meta.dirname),
  },
  html: async (content) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${pagePolicy}" />
    <meta name="viewport" content="${viewport}" />
    <title>pico</title>
    <style>${styles}</style>
${content.plugins.map(({ entry }) => `    <link rel="modulepreload" href="${entry}" />\n`).join("")}  </head>
  <body>
    <header id="bar"></header>
    <div id="status"></div>
    <main id="pages"></main>
    <script type="application/json" id="content">${JSON.stringify(content).replaceAll("<", "\\u003c")}</script>
    <script type="module" src="page.js"></script>
  </body>
</html>
`,
} satisfies Shell;
