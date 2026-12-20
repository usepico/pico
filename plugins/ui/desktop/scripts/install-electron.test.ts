import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { installElectron } from "@usepico/ui-desktop/install-electron";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const writeBinary = (path: string, exitCode: number) => {
  writeFileSync(path, `#!/bin/sh\nexit ${exitCode}\n`);
  chmodSync(path, 0o755);
};

// An electron package whose install.js, like electron's, skips when path.txt names a binary that
// exists, and otherwise puts a binary that starts in dist/ and logs that it ran.
const electronPackage = (dist: "starts" | "fails", installer: "works" | "fails" = "works") => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-install-electron-"));
  roots.push(dir);
  mkdirSync(join(dir, "dist"));
  writeBinary(join(dir, "dist", "electron"), dist === "starts" ? 0 : 1);
  writeFileSync(join(dir, "path.txt"), "electron");
  writeFileSync(
    join(dir, "install.js"),
    `${installer === "fails" ? "process.exit(1);\n" : ""}const fs = require("node:fs");
const path = require("node:path");
const dist = path.join(__dirname, "dist");
if (fs.existsSync(path.join(__dirname, "path.txt")) && fs.existsSync(path.join(dist, "electron"))) process.exit(0);
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, "electron"), "#!/bin/sh\\nexit 0\\n", { mode: 0o755 });
fs.writeFileSync(path.join(__dirname, "path.txt"), "electron");
fs.appendFileSync(path.join(__dirname, "installs.log"), "installed\\n");
`,
  );
  return dir;
};

const startsIn = (dir: string) =>
  Bun.spawnSync([join(dir, "dist", readFileSync(join(dir, "path.txt"), "utf8"))]).exitCode === 0;

const installs = (dir: string) =>
  existsSync(join(dir, "installs.log")) ? readFileSync(join(dir, "installs.log"), "utf8") : "";

describe("installElectron", () => {
  it("installs Electron again over a dist whose binary exists but does not start", () => {
    const dir = electronPackage("fails");
    installElectron(dir);
    expect({ starts: startsIn(dir), installs: installs(dir) }).toStrictEqual({
      starts: true,
      installs: "installed\n",
    });
  });

  it("fails when the installer leaves no Electron that starts", () => {
    const dir = electronPackage("fails", "fails");
    expect(() => installElectron(dir)).toThrow(`could not install Electron into ${dir}`);
  });

  it("leaves an Electron that starts as it is", () => {
    const dir = electronPackage("starts");
    installElectron(dir);
    expect({ starts: startsIn(dir), installs: installs(dir) }).toStrictEqual({
      starts: true,
      installs: "",
    });
  });
});
