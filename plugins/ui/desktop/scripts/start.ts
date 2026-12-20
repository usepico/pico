// Builds the desktop app, then runs it with Electron, passing every argument through, such as
// --home <dir> and --user-data-dir=<dir>. Usage: bun run desktop -- [--home <dir>] [Electron flags]
import { join } from "node:path";
import electron from "electron";
import { build } from "./build.ts";

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electron;
if (typeof binary !== "string") throw new Error("the electron package names no binary");
const out = join(import.meta.dirname, "../dist");
await build(out);
const app = Bun.spawn([binary, out, ...Bun.argv.slice(2)], {
  stdio: ["inherit", "inherit", "inherit"],
});
process.exitCode = await app.exited;
