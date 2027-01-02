import { expect, it } from "@effect/vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import electron from "electron";
import { build } from "@usepico/ui-desktop/build";

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electron;

it("runs the copy, and ends well, when the page's window code does not load and nothing reads stderr", async () => {
  if (typeof binary !== "string") throw new Error("the electron package names no binary");
  const root = mkdtempSync(join(realpathSync(tmpdir()), "loader-"));
  try {
    const app = join(root, "app");
    await build(app);
    writeFileSync(
      join(app, "window", "main.js"),
      "export default (context) => console.log(`copy for ${context.failed}`);\n",
    );
    const id = "0123456789ab";
    const home = join(root, "home");
    const desktop = join(home, "page", id, "desktop");
    mkdirSync(desktop, { recursive: true });
    writeFileSync(join(home, "page", "current.json"), JSON.stringify({ page: id }));
    writeFileSync(join(desktop, "main.js"), "throw new Error('broken');\n");
    // The process substitution ends at once, so the loader writes to a pipe with no reader.
    const run = spawnSync(
      "bash",
      [
        "-c",
        'exec 2> >(exit 0); sleep 1; "$0" "$1" --home "$2"',
        binary,
        join(app, "main.js"),
        home,
      ],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8" },
    );
    expect({ status: run.status, stdout: run.stdout }).toStrictEqual({
      status: 0,
      stdout: `copy for ${id}\n`,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
