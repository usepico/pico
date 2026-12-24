// Builds what deviceDb loads into the directory a shell serves its page from: worker.js and
// wa-sqlite.wasm. The worker compiles the wasm only from an application/wasm response.
import { join } from "node:path";

const page = join(import.meta.dirname, "..");

export const buildDeviceDb = async (out: string) => {
  const result = await Bun.build({
    entrypoints: [join(page, "src/worker.ts")],
    outdir: out,
    target: "browser",
    format: "esm",
    naming: "worker.js",
    minify: true,
  });
  if (!result.success)
    throw new AggregateError(result.logs, "the device database worker build failed");
  await Bun.write(
    join(out, "wa-sqlite.wasm"),
    Bun.file(Bun.resolveSync("@effect/wa-sqlite/dist/wa-sqlite.wasm", page)),
  );
};
