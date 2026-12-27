// Builds the page the iOS app comes with into one directory: index.html and page.js. It pairs, fetches the page
// of the pico it is paired with, and keeps it; the page pico built shows everything else.
import { join } from "node:path";
import { contentSecurityPolicy, styles, viewport } from "../src/shell.ts";

const mobile = join(import.meta.dirname, "..");

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <meta name="viewport" content="${viewport}" />
    <title>pico</title>
    <style>${styles}</style>
    <style>#status { padding-top: env(safe-area-inset-top); }</style>
  </head>
  <body>
    <div id="status"></div>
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
