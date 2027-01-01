// @effect-diagnostics nodeBuiltinImport:off
import { join } from "node:path";
import { mainFile, preloadFile } from "./window-files.ts";

const here = import.meta.dirname;

const built = async (config: Bun.BuildConfig) => {
  const result = await Bun.build({
    ...config,
    external: ["electron"],
    // Without comments, which name the files they came from, and with the modules in the order
    // they were imported, the same code gives the same bytes wherever the release is.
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
    entrypoints: [join(here, "main/main.ts")],
    target: "node",
    format: "esm",
  }),
  // Electron loads the preload script of a sandboxed page only as CommonJS.
  [preloadFile]: await built({
    entrypoints: [join(here, "main/preload.ts")],
    target: "browser",
    format: "cjs",
  }),
});
