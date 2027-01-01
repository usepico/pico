// Builds the desktop app into one directory that `electron <dir>` runs: the loader as main.js, and beside it
// in window/ the copy of the window code that runs when no page brings its own.
// Usage: bun plugins/ui/desktop/scripts/build.ts [--out <dir>]
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { windowCode } from "../src/window-code.ts";

const desktop = join(import.meta.dirname, "..");

export const build = async (out: string) => {
  const result = await Bun.build({
    entrypoints: [join(desktop, "src/main/loader.ts")],
    outdir: out,
    target: "node",
    format: "esm",
    external: ["electron"],
    minify: { whitespace: true, syntax: true },
    naming: "main.js",
  });
  if (!result.success) throw new AggregateError(result.logs, "the desktop loader did not build");
  await mkdir(join(out, "window"), { recursive: true });
  for (const [name, bytes] of Object.entries(await windowCode()))
    await Bun.write(join(out, "window", name), bytes);
  await Bun.write(
    join(out, "package.json"),
    `${JSON.stringify({ name: "@usepico/ui-desktop", type: "module", main: "main.js" })}\n`,
  );
};

if (import.meta.main) {
  const at = Bun.argv.indexOf("--out");
  await build(at === -1 ? join(desktop, "dist") : (Bun.argv[at + 1] ?? join(desktop, "dist")));
}
