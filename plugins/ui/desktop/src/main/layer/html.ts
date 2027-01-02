// @effect-diagnostics nodeBuiltinImport:off
import { createHash } from "node:crypto";
import { Theme } from "@usepico/ui/client";
import { colorTokens } from "../../layer/bridge.ts";

const defaultOf = (token: string) => {
  const value = Theme.defaults[token];
  if (value === undefined) throw new Error(`pico/ui's default theme has no ${token}`);
  return `light-dark(${value.light}, ${value.dark})`;
};

const styles = (font: string) => `
  @font-face { font-family: "Onest"; src: url("${font}") format("woff2"); font-weight: 100 900; font-display: block; }
  :root { color-scheme: light dark; ${colorTokens.map((token) => `--${token}: ${defaultOf(token)};`).join(" ")} --shadow: ${defaultOf("shadow")}; --radius: 8px; --hover: color-mix(in oklab, var(--foreground) 5%, transparent); --ease: cubic-bezier(0.32, 0.72, 0, 1); --panel-radius: calc(var(--radius) + 4px); }
  html, body { height: 100%; margin: 0; overflow: hidden; background: transparent; }
  body { font: 13.5px/1.5 Onest, ui-sans-serif, system-ui, sans-serif; -webkit-font-smoothing: antialiased; font-variant-ligatures: none; color: var(--foreground); user-select: none; }
  html:not([data-open]) body { -webkit-app-region: drag; }
  .strip { position: fixed; inset: 0 0 auto; height: 44px; background: var(--sidebar); }
  .strip[hidden] { display: none; }
  .hosts-button { position: fixed; top: 8px; left: max(16px, env(titlebar-area-x, 16px)); box-sizing: border-box; display: flex; align-items: center; gap: 7px; height: 28px; max-width: calc(var(--name-max, 230px) + 70px); margin: 0; padding: 0 8px 0 9px; border: 0; border-radius: var(--radius); background: none; color: var(--foreground); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; -webkit-app-region: no-drag; transition: background-color 0.16s; }
  .hosts-button:hover, .hosts-button[aria-expanded="true"] { background: var(--hover); }
  .hosts-button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .hosts-button[hidden] { display: none; }
  .hosts-button svg { flex: none; }
  .hosts-button > svg:last-child { color: var(--muted-foreground); }
  .hosts-button.icon-only .name { display: none; }
  .name { display: flex; min-width: 0; max-width: var(--name-max, 230px); white-space: nowrap; }
  .computer { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .folder { flex: 0 0 auto; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .pico-menu { position: fixed; inset: auto; margin: 0; padding: 5px; box-sizing: border-box; width: max-content; min-width: 272px; max-width: min(360px, calc(100vw - 8px)); max-height: calc(100vh - 8px); overflow: auto; background: var(--popover); color: var(--popover-foreground); border: 0; border-radius: var(--panel-radius); box-shadow: 0 0 0 1px light-dark(rgb(20 20 40 / 0.08), transparent), inset 0 0 0 1px light-dark(transparent, rgb(255 255 255 / 0.08)), 0 12px 36px -8px var(--shadow); -webkit-app-region: no-drag; }
  .pico-menu:popover-open { animation: pop 0.16s var(--ease); }
  @keyframes pop { from { opacity: 0; scale: 0.97; } }
  .pico-menu-item { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; min-height: 32px; padding: 6px 9px; border: 0; border-radius: var(--radius); background: none; color: inherit; font: inherit; line-height: 20px; text-align: left; cursor: pointer; }
  .pico-menu-item:hover, .pico-menu-item:focus { background: var(--hover); }
  .pico-menu-item[aria-checked="true"] { background: var(--accent); }
  .pico-menu-item:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .pico-menu-icon { flex: none; display: flex; }
  .pico-menu-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pico-menu-key { flex: none; color: var(--muted-foreground); font-size: 12px; font-variant-numeric: tabular-nums; }
  .pico-menu-problem { margin: 4px 8px; max-width: 320px; font-size: 12px; color: var(--destructive); user-select: text; }
  @media (prefers-reduced-motion: reduce) { .pico-menu:popover-open { animation-duration: 0.01ms; } .hosts-button { transition-duration: 0.01ms; } }
`;

export interface LayerPage {
  readonly html: string;
  // What the script of the page is: the one thing that its policy lets run.
  readonly script: string;
}

// The app's own page: its script and the font it wears as Onest, both inside it, so that it loads nothing and its policy
// names the script by its hash.
export const layerPage = ({ script, font }: { script: string; font: string }): LayerPage => {
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`,
    "connect-src ws://127.0.0.1:*",
    "style-src 'unsafe-inline'",
    "font-src data:",
  ].join("; ");
  return {
    script,
    html: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <title>pico</title>
    <style>${styles(font)}</style>
  </head>
  <body>
    <script>${script}</script>
  </body>
</html>
`,
  };
};
