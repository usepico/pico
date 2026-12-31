// Builds the two pages the iOS app comes with into one directory. index.html and page.js, which a host's web view shows
// while the host has no page of its own: it fetches the page of the pico and keeps it, and the page pico built shows
// everything else. app/index.html and app/page.js are the app's own page, which has the hosts and pairs.
import { join } from "node:path";
import { contentSecurityPolicy, styles, viewport } from "../src/shell.ts";

const mobile = join(import.meta.dirname, "..");

const getting = `
  #getting { flex: 1; min-height: 0; display: flex; }
  #pages:empty { display: none; }
  .pico-getting { box-sizing: border-box; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); text-align: center; }
  .pico-getting h1 { margin: 0; font-size: 22px; font-weight: 600; }
  .pico-getting p { margin: 0; color: var(--muted-foreground); font-size: 15px; overflow-wrap: anywhere; }
  .pico-getting button { min-height: 44px; padding: 0 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); color: var(--foreground); }
  .pico-getting-bar { width: min(100%, 320px); height: 8px; accent-color: var(--primary); }
`;

const hosts = `
  body { display: block; overflow: auto; }
  #hosts { min-height: 100%; }
  #hosts > div { min-height: 100vh; }
  .pico-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .pico-button { min-height: 44px; padding: 0 16px; border: 0; border-radius: 12px; background: none; color: var(--foreground); font-size: 16px; font-weight: 500; }
  .pico-button:active { opacity: 0.7; }
  .pico-button:disabled { opacity: 0.45; }
  .pico-filled { background: var(--accent); }
  .pico-main { background: var(--primary); color: var(--primary-foreground); font-weight: 600; }
  .pico-quiet { padding: 0 12px; color: var(--muted-foreground); }
  .pico-bar { position: sticky; top: 0; z-index: 1; box-sizing: border-box; height: calc(52px + env(safe-area-inset-top)); padding: env(safe-area-inset-top) max(4px, env(safe-area-inset-right)) 0 max(4px, env(safe-area-inset-left)); display: flex; align-items: center; border-bottom: 1px solid var(--border); background: var(--background); }
  .pico-bar h1 { outline: none; flex: 1; min-width: 0; margin: 0; text-align: center; font-size: 17px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pico-bar-slot { flex: none; width: 48px; height: 44px; }
  .pico-back { display: grid; place-items: center; padding: 0; border: 0; background: none; color: var(--primary); }
  .pico-chevron { width: 11px; height: 11px; margin-left: 5px; border: solid currentColor; border-width: 0 0 2.5px 2.5px; border-radius: 1px; transform: rotate(45deg); }
  .pico-start { box-sizing: border-box; min-height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; gap: 12px; padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(32px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); }
  .pico-start h1 { margin: 0; font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; }
  .pico-start p { margin: 0 0 12px; color: var(--muted-foreground); font-size: 17px; }
  .pico-mark { align-self: center; margin: auto 0; display: grid; grid-template-columns: repeat(4, 22px); gap: 14px; }
  .pico-mark span { width: 22px; height: 22px; box-sizing: border-box; border: 2px solid var(--muted-foreground); border-radius: 50%; }
  .pico-start .pico-button { min-height: 52px; border-radius: 15px; font-size: 17px; }
  .pico-start .pico-quiet { color: var(--primary); }
  .pico-start [role="alert"] p, .pico-start > div p { margin-top: 8px; }
  .pico-problem { margin: 8px 0 0; color: var(--destructive); font-size: 15px; }
  .pico-hosts { box-sizing: border-box; padding: 0 max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  .pico-hosts > .pico-problem { margin: 12px 0 0; }
  .pico-notice + .pico-hosts { padding-bottom: 96px; }
  .pico-hosts ul { margin: 0 0 8px; padding: 0; list-style: none; }
  .pico-host { padding: 18px 0 12px; border-bottom: 1px solid var(--border); }
  .pico-host h2 { margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .pico-tag { margin-left: 4px; padding: 1px 8px; border-radius: 10px; background: var(--accent); font-size: 12.5px; font-weight: 600; color: var(--primary); vertical-align: 2px; }
  .pico-line { margin: 2px 0 0; color: var(--muted-foreground); font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
  .pico-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 10px; }
  .pico-actions .pico-filled { max-width: 100%; margin-right: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pico-quiet-actions { display: flex; margin-left: -12px; }
  .pico-renaming { display: flex; align-items: center; gap: 8px; }
  .pico-renaming .pico-tag { flex: none; margin-left: 0; }
  .pico-name { display: block; flex: 1; min-width: 0; }
  .pico-name input { display: block; box-sizing: border-box; width: 100%; height: 36px; margin: 0; padding: 0 10px; border: 0; border-radius: 9px; outline: 0; background: var(--card, var(--background)); box-shadow: inset 0 0 0 1.5px var(--ring); color: var(--foreground); font: inherit; font-size: 18px; font-weight: 600; }
  .pico-add { display: block; width: 100%; margin-top: 12px; background: var(--accent); }
  .pico-add::before { content: "+"; margin-right: 8px; font-weight: 400; color: var(--muted-foreground); }
  .pico-notice { position: fixed; z-index: 2; left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right)); bottom: max(16px, env(safe-area-inset-bottom)); display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 4px 4px 4px 16px; border-radius: 14px; background: var(--popover); color: var(--popover-foreground); box-shadow: 0 0 0 1px var(--border), 0 12px 36px -8px var(--shadow); }
  .pico-notice:has(+ .pico-start) { top: max(12px, env(safe-area-inset-top)); bottom: auto; }
  .pico-notice .pico-button { color: var(--primary); }
  .pico-pair { box-sizing: border-box; width: 100%; max-width: none; height: 100%; max-height: none; margin: 0; padding: 0; border: 0; background: var(--background); color: var(--foreground); }
  .pico-pair[open] { display: flex; flex-direction: column; }
  .pico-pair-body { flex: 1; overflow: auto; padding: 20px max(20px, env(safe-area-inset-right)) max(32px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left)); }
  .pico-pair-body > p { margin: 0 0 20px; color: var(--muted-foreground); font-size: 16px; }
  .pico-form { display: grid; gap: 12px; }
  .pico-form label { display: grid; gap: 6px; font-size: 14px; color: var(--muted-foreground); }
  .pico-form input { box-sizing: border-box; width: 100%; height: 48px; padding: 0 14px; border: 0; border-radius: 13px; outline: 0; background: var(--accent); box-shadow: none; color: var(--foreground); font-size: 16px; }
  .pico-form input:focus { box-shadow: inset 0 0 0 1.5px var(--ring); }
  .pico-form .pico-line { margin: 0; }
  .pico-form .pico-problem { margin: 0; }
  .pico-form .pico-main { min-height: 52px; margin-top: 8px; border-radius: 15px; font-size: 17px; }
  .pico-form .pico-quiet { color: var(--primary); }
`;

const page = (css: string, body: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <meta name="viewport" content="${viewport}" />
    <title>pico</title>
    <style>${styles}</style>
    <style>${css}</style>
  </head>
  <body>
${body}
    <script type="module" src="page.js"></script>
  </body>
</html>
`;

const bundle = async (entry: string, out: string, html: string) => {
  const result = await Bun.build({
    entrypoints: [join(mobile, entry)],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "page.js",
    minify: true,
  });
  if (!result.success) throw new AggregateError(result.logs, `${entry} did not build`);
  await Bun.write(join(out, "index.html"), html);
};

export const build = async (out: string) => {
  await bundle(
    "src/installed/page.ts",
    out,
    page(getting, '    <main id="getting"></main>\n    <main id="pages"></main>'),
  );
  await bundle(
    "src/app/page.ts",
    join(out, "app"),
    page(hosts, '    <main id="hosts"></main>\n    <div id="pair"></div>'),
  );
};
