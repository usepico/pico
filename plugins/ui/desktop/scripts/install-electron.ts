// Runs electron's installer unless the electron package already holds an Electron that starts.
// Electron's own check passes for any dist whose binary exists, such as one that bun copied from
// its cache without the symlinks inside Electron Framework.framework, which then fails to start.
// Usage: bun plugins/ui/desktop/scripts/install-electron.ts
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const starts = (electronDir: string): boolean => {
  try {
    const binary = join(electronDir, "dist", readFileSync(join(electronDir, "path.txt"), "utf8"));
    const run = Bun.spawnSync([binary, "--version"], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdout: "ignore",
      stderr: "ignore",
    });
    return run.exitCode === 0;
  } catch {
    return false;
  }
};

export const installElectron = (electronDir: string): void => {
  if (starts(electronDir)) return;
  rmSync(join(electronDir, "dist"), { recursive: true, force: true });
  const install = Bun.spawnSync([process.execPath, join(electronDir, "install.js")], {
    stdio: ["inherit", "inherit", "inherit"],
  });
  if (install.exitCode !== 0 || !starts(electronDir)) {
    throw new Error(`could not install Electron into ${electronDir}`);
  }
};

if (import.meta.main) {
  installElectron(dirname(Bun.resolveSync("electron/package.json", import.meta.dir)));
}
