// Builds the page the iOS app comes with into one directory: index.html and page.js. It pairs, fetches the page
// of the pico it is paired with, and keeps it; the page pico built shows everything else.
import { join } from "node:path";
import { contentSecurityPolicy, styles, viewport } from "../src/shell.ts";

const mobile = join(import.meta.dirname, "..");

const getting = `
  #getting { flex: 1; min-height: 0; display: flex; }
  #pages:empty { display: none; }
  .pico-getting { box-sizing: border-box; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); text-align: center; }
  .pico-getting h1 { margin: 0; font-size: 22px; font-weight: 600; }
  .pico-getting p { margin: 0; color: var(--muted-foreground); font-size: 15px; overflow-wrap: anywhere; }
  .pico-getting-bar { width: min(100%, 320px); height: 8px; accent-color: var(--primary); }
`;

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <meta name="viewport" content="${viewport}" />
    <title>pico</title>
    <style>${styles}</style>
    <style>${getting}</style>
  </head>
  <body>
    <main id="getting"></main>
    <main id="pages"></main>
    <div id="pair"></div>
    <script type="module" src="page.js"></script>
  </body>
</html>
`;

export const build = async (out: string) => {
  const result = await Bun.build({
    entrypoints: [join(mobile, "src/installed/page.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "page.js",
    minify: true,
  });
  if (!result.success) throw new AggregateError(result.logs, "the app's own page did not build");
  await Bun.write(join(out, "index.html"), html);
};
