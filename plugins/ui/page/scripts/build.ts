// Builds what deviceDb loads into the directory a shell serves its page from.
import { join } from "node:path";
import { wasm, worker } from "../src/device-db-files.ts";

export const buildDeviceDb = async (out: string) => {
  const result = await Bun.build({
    entrypoints: [worker],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "worker.js",
    minify: true,
  });
  if (!result.success)
    throw new AggregateError(result.logs, "the device database worker build failed");
  await Bun.write(join(out, "wa-sqlite.wasm"), Bun.file(wasm));
};
