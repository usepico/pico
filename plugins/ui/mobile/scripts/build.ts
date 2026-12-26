// Builds the page the iOS app shows into one directory: index.html, page.js, effect/,
// worker.js and wa-sqlite.wasm.
import { join } from "node:path";
import { buildDeviceDb } from "@usepico/ui-page/build";
import { buildSharedEffect, effectOfTheWindow } from "@usepico/ui-page/shared-effect";

const mobile = join(import.meta.dirname, "..");

const contentSecurityPolicy = (importMap: string) =>
  [
    "default-src 'none'",
    // Plugin bundles are imported from blob: URLs. Only code already running in the page can make
    // one, and every module the page imports itself is checked against its sha256 first.
    `script-src 'self' 'wasm-unsafe-eval' blob: ${importMap}`,
    "worker-src 'self'",
    // pico/server or a relay on this machine, and the relay of a pairing link, which may be on any host.
    "connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss:",
    "style-src 'unsafe-inline'",
    "img-src blob:",
  ].join("; ");

const styles = `
  :root { color-scheme: light dark; }
  html, body { height: 100%; margin: 0; overflow: hidden; -webkit-text-size-adjust: 100%; }
  body { font: 16px/1.5 var(--font-sans); background: var(--background); color: var(--foreground); display: flex; flex-direction: column; }
  button, input, textarea { font: inherit; color: inherit; }
  #bar { flex: none; position: relative; z-index: 1; display: flex; align-items: center; min-height: 44px; padding: env(safe-area-inset-top) max(4px, env(safe-area-inset-right)) 0 max(4px, env(safe-area-inset-left)); background: var(--background); border-bottom: 1px solid var(--border); }
  .pico-bar-button { width: 44px; height: 44px; padding: 10px; border: 0; background: none; color: var(--primary); }
  .pico-bar-button[hidden] { display: none; }
  .pico-bar-button:active { opacity: 0.4; }
  .pico-bar-button svg { display: block; width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .pico-bar-text { padding: 0; }
  .pico-bar-title:has(+ [hidden]) { margin-right: 44px; }
  .pico-bar-title { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-align: center; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 600; }
  #status { flex: none; }
  .pico-status { padding: 6px max(16px, env(safe-area-inset-right)) 6px max(16px, env(safe-area-inset-left)); background: var(--muted); border-bottom: 1px solid var(--border); color: var(--muted-foreground); font-size: 13px; line-height: 1.4; }
  .pico-status p { margin: 0; overflow-wrap: anywhere; }
  .pico-status [role="status"] { color: var(--foreground); font-weight: 500; }
  #pages { flex: 1; min-height: 0; position: relative; overflow: hidden; }
  .pico-tab { position: absolute; inset: 0; box-sizing: border-box; overflow: auto; background: var(--background); box-shadow: 0 0 24px rgb(0 0 0 / 0.16); padding: 12px max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  .pico-pair { box-sizing: border-box; width: 100%; max-width: none; height: 100%; max-height: none; margin: 0; overflow: auto; border: 0; padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); background: var(--background); color: var(--foreground); }
  .pico-pair h1 { margin: 0; outline: none; font-size: 22px; }
  .pico-pair label { display: block; margin: 16px 0; }
  .pico-pair input { display: block; box-sizing: border-box; width: 100%; min-height: 44px; padding: 8px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); }
  .pico-pair button, .pico-status button { min-height: 44px; margin: 4px 8px 4px 0; padding: 0 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); color: var(--foreground); }
  .pico-pair button:disabled { opacity: 0.5; }
  .pico-covered:not(.pico-under) { visibility: hidden; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 240px; max-width: calc(100vw - 8px); max-height: calc(100vh - 8px); overflow: auto; box-sizing: border-box; background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: 0 8px 32px rgb(0 0 0 / 0.2); }
  .pico-menu-item { display: block; width: 100%; min-height: 44px; text-align: left; border: 0; background: none; padding: 8px 12px; border-radius: calc(var(--radius) - 2px); }
  .pico-menu-item:active { background: var(--accent); color: var(--accent-foreground); }
  .pico-menu-item:focus { outline: none; }
  .pico-menu-item:focus-visible { background: var(--accent); color: var(--accent-foreground); }
  .pico-menu-problem, .pico-menu-notice, .pico-menu-empty { margin: 8px 12px; max-width: 320px; font-size: 13px; overflow-wrap: anywhere; }
  .pico-menu-notice, .pico-menu-empty { color: var(--muted-foreground); }
  .pico-menu-problem { color: var(--destructive); }
`;

type SharedEffect = Awaited<ReturnType<typeof buildSharedEffect>>;

const html = (effect: SharedEffect) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(effect.csp)}" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
    <title>pico</title>
    <style>${styles}</style>
  </head>
  <body>
    <header id="bar"></header>
    <div id="status"></div>
    <main id="pages"></main>
    <div id="pair"></div>
    ${effect.tag}
    <script type="module" src="page.js"></script>
  </body>
</html>
`;

export const build = async (out: string) => {
  const result = await Bun.build({
    entrypoints: [join(mobile, "src/page/page.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "page.js",
    minify: true,
    plugins: [effectOfTheWindow(mobile)],
  });
  if (!result.success) throw new AggregateError(result.logs, "the phone page build failed");
  await buildDeviceDb(out);
  await Bun.write(join(out, "index.html"), html(await buildSharedEffect(out)));
};
