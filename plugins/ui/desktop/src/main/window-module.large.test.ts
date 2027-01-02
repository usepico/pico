import { expect, it } from "@effect/vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import electron from "electron";
import shell from "@usepico/ui-desktop/shell";

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electron;

// Node decides by the nearest package.json whether a .js file is a module, and Bun does not, so Electron's
// own Node imports the file.
const imports = (file: string) => {
  if (typeof binary !== "string") throw new Error("the electron package names no binary");
  return spawnSync(
    binary,
    ["-e", `import(${JSON.stringify(pathToFileURL(file).href)}).then(() => console.log("loaded"))`],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8" },
  );
};

it("loads the window code of a page as a module in a home below a package.json that says commonjs, because the page brings a package.json of its own", () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "window-module-"));
  try {
    writeFileSync(join(root, "package.json"), '{"type":"commonjs"}\n');
    const desktop = join(root, "home", "page", "0123456789ab", "desktop");
    mkdirSync(desktop, { recursive: true });
    writeFileSync(join(desktop, "main.js"), "export default () => {};\n");
    expect(imports(join(desktop, "main.js")).stdout).toBe("");
    writeFileSync(join(desktop, "package.json"), shell.files["package.json"] ?? "");
    expect(imports(join(desktop, "main.js")).stdout).toBe("loaded\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
