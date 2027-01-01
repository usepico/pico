import { join } from "node:path";
import { mainFile, packageFile, preloadFile } from "../src/window-files.ts";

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

// The window's main process code and the preload script of its page. Each start of pico puts them in the
// page, and pico.app holds a copy.
export const windowCode = async () => ({
  [mainFile]: await built({
    entrypoints: [join(here, "../src/main/main.ts")],
    target: "node",
    format: "esm",
  }),
  // Electron loads the preload script of a sandboxed page only as CommonJS.
  [preloadFile]: await built({
    entrypoints: [join(here, "../src/main/preload.ts")],
    target: "browser",
    format: "cjs",
  }),
  [packageFile]: new TextEncoder().encode('{"type":"module"}\n'),
});
