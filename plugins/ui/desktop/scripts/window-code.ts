import { join } from "node:path";
import { layerPreloadFile, mainFile, packageFile, preloadFile } from "../src/window-files.ts";

const here = import.meta.dirname;

const built = async (config: Bun.BuildConfig) => {
  const result = await Bun.build({
    ...config,
    external: ["electron"],
    // The comments Bun leaves name the files they came from by their place in the release.
    minify: { whitespace: true, syntax: true },
  });
  const [output] = result.outputs;
  if (!result.success || output === undefined)
    throw new AggregateError(result.logs, "the window code did not build");
  return new Uint8Array(await output.arrayBuffer());
};

const onest = Bun.resolveSync(
  "@fontsource-variable/onest/files/onest-latin-wght-normal.woff2",
  here,
);

// The script of the app's own page and the font it wears, as the module "pico:layer" that main.ts imports, so that the
// page comes out of main.js and nothing is read from disk at run time.
const layerModule = async (): Promise<Bun.BunPlugin> => {
  const script = new TextDecoder().decode(
    await built({
      entrypoints: [join(here, "../src/layer/page.ts")],
      target: "browser",
      format: "iife",
    }),
  );
  const font = `data:font/woff2;base64,${Buffer.from(await Bun.file(onest).arrayBuffer()).toString("base64")}`;
  return {
    name: "pico-layer",
    setup: (build) => {
      build.onResolve({ filter: /^pico:layer$/u }, () => ({ path: "layer", namespace: "pico" }));
      build.onLoad({ filter: /.*/u, namespace: "pico" }, () => ({
        contents: `export const script = ${JSON.stringify(script)}; export const font = ${JSON.stringify(font)};`,
        loader: "js",
      }));
    },
  };
};

// The window's main process code and the preload script of its page. Each start of pico puts them in the
// page, and pico.app holds a copy.
export const windowCode = async () => ({
  [mainFile]: await built({
    entrypoints: [join(here, "../src/main/main.ts")],
    target: "node",
    format: "esm",
    plugins: [await layerModule()],
  }),
  // Electron loads the preload script of a sandboxed page only as CommonJS.
  [preloadFile]: await built({
    entrypoints: [join(here, "../src/main/preload.ts")],
    target: "browser",
    format: "cjs",
  }),
  [layerPreloadFile]: await built({
    entrypoints: [join(here, "../src/layer/preload.ts")],
    target: "browser",
    format: "cjs",
  }),
  [packageFile]: new TextEncoder().encode('{"type":"module"}\n'),
});
