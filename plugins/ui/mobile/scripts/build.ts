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
  .pico-start { box-sizing: border-box; min-height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; gap: 12px; padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(32px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); }
  .pico-start h1 { margin: 0; font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; }
  .pico-start p { margin: 0 0 12px; color: var(--muted-foreground); font-size: 17px; }
  .pico-mark { align-self: center; margin: auto 0; display: grid; grid-template-columns: repeat(4, 22px); gap: 14px; }
  .pico-mark span { width: 22px; height: 22px; box-sizing: border-box; border: 2px solid var(--muted-foreground); border-radius: 50%; }
  .pico-start button, .pico-hosts button, .pico-notice button { min-height: 44px; padding: 0 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); color: var(--foreground); }
  .pico-start button.pico-primary { border-color: var(--primary); background: var(--primary); color: var(--primary-foreground); font-weight: 600; }
  .pico-start button.pico-quiet { border-color: transparent; background: none; color: var(--primary); }
  .pico-hosts { box-sizing: border-box; padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  .pico-hosts header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  .pico-hosts h1 { margin: 0; font-size: 28px; font-weight: 700; }
  .pico-hosts ul { margin: 0 0 16px; padding: 0; list-style: none; }
  .pico-host { padding: 16px 0; border-top: 1px solid var(--border); }
  .pico-host h2 { margin: 0; font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
  .pico-tag { margin-left: 6px; font-size: 13px; font-weight: 500; color: var(--primary); }
  .pico-line { margin: 4px 0 0; color: var(--muted-foreground); font-size: 15px; overflow-wrap: anywhere; }
  .pico-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .pico-host form label { display: block; margin-bottom: 8px; }
  .pico-host form input { display: block; box-sizing: border-box; width: 100%; min-height: 44px; margin-top: 4px; padding: 8px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); }
  .pico-host form button { margin: 8px 8px 0 0; }
  .pico-notice { position: fixed; z-index: 2; left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right)); top: max(12px, env(safe-area-inset-top)); display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 8px 8px 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--popover); color: var(--popover-foreground); box-shadow: 0 8px 32px var(--shadow); }
  .pico-start [role="alert"] p, .pico-start > div p { margin-top: 8px; }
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
