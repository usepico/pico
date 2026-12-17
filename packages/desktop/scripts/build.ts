// Builds the desktop app into one directory that `electron <dir>` runs: main.js, preload.cjs,
// page.js and index.html. Usage: bun packages/desktop/scripts/build.ts [--out <dir>]
import { contentSecurityPolicy } from "../src/window.ts";

const desktop = `${import.meta.dir}/..`;

const reactNativeWeb: Bun.BunPlugin = {
  name: "react-native-is-react-native-web",
  setup(build) {
    build.onResolve({ filter: /^react-native$/u }, ({ importer }) => ({
      path: Bun.resolveSync("react-native-web", importer),
    }));
  },
};

const built = async (config: Bun.BuildConfig) => {
  const result = await Bun.build(config);
  if (!result.success) throw new AggregateError(result.logs, "the desktop build failed");
};

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>pico</title>
    <style>html, body, #root { height: 100%; margin: 0; } #root { display: flex; }</style>
  </head>
  <body>
    <div id="root"></div>
    <script src="page.js"></script>
  </body>
</html>
`;

export const build = async (out: string) => {
  await built({
    entrypoints: [`${desktop}/electron/main.ts`],
    outdir: out,
    target: "node",
    format: "esm",
    external: ["electron"],
    naming: "main.js",
  });
  await built({
    entrypoints: [`${desktop}/electron/preload.ts`],
    outdir: out,
    target: "node",
    format: "cjs",
    external: ["electron"],
    naming: "preload.cjs",
  });
  await built({
    entrypoints: [`${desktop}/electron/page.tsx`],
    outdir: out,
    target: "browser",
    format: "iife",
    naming: "page.js",
    plugins: [reactNativeWeb],
    define: { "process.env.NODE_ENV": '"production"' },
    minify: true,
  });
  await Bun.write(`${out}/index.html`, html);
  await Bun.write(
    `${out}/package.json`,
    `${JSON.stringify({ type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? `${desktop}/dist` : (Bun.argv[at + 1] ?? `${desktop}/dist`));
}
