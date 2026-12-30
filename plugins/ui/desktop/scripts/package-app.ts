// Packages the desktop app as a pico app that runs on its own: Electron's own files with the app built into
// them, named pico, at the release's version. On macOS it is signed ad hoc, since macOS on Apple silicon
// refuses to run code whose signature an edit broke.
// Usage: bun plugins/ui/desktop/scripts/package-app.ts --platform <darwin|win32> --version <version> --out <dir>
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "./build.ts";

export const bundleIdentifier = "com.usepico.pico.desktop";

export const renamedPlist = (xml: string, version: string): string => {
  const values: Record<string, string> = {
    CFBundleDisplayName: "pico",
    CFBundleName: "pico",
    CFBundleExecutable: "pico",
    CFBundleIdentifier: bundleIdentifier,
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  };
  return Object.entries(values).reduce((text, [key, value]) => {
    const entry = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`, "u");
    if (!entry.test(text)) throw new Error(`Info.plist has no ${key}`);
    return text.replace(entry, (_, open: string, close: string) => `${open}${value}${close}`);
  }, xml);
};

const run = (program: string, args: ReadonlyArray<string>) => {
  const result = spawnSync(program, args, { stdio: ["ignore", "inherit", "inherit"] });
  if (result.status !== 0) throw new Error(`${program} ${args.join(" ")} failed`);
};

export const packageApp = async (options: {
  readonly platform: "darwin" | "win32";
  readonly version: string;
  readonly out: string;
}): Promise<void> => {
  const { platform, version, out } = options;
  const dist = join(dirname(Bun.resolveSync("electron/package.json", import.meta.dir)), "dist");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const built = join(out, ".built");
  await build(built);
  const manifest = JSON.parse(readFileSync(join(built, "package.json"), "utf8")) as object;
  writeFileSync(join(built, "package.json"), `${JSON.stringify({ ...manifest, version })}\n`);
  const resources =
    platform === "darwin" ? join(out, "pico.app", "Contents", "Resources") : join(out, "resources");
  if (platform === "darwin") {
    // cp keeps the symlinks inside Electron Framework.framework; cpSync would not.
    run("cp", ["-R", join(dist, "Electron.app"), join(out, "pico.app")]);
    const contents = join(out, "pico.app", "Contents");
    renameSync(join(contents, "MacOS", "Electron"), join(contents, "MacOS", "pico"));
    const plist = join(contents, "Info.plist");
    writeFileSync(plist, renamedPlist(readFileSync(plist, "utf8"), version));
    for (const name of ["LICENSE", "LICENSES.chromium.html"])
      cpSync(join(dist, name), join(out, name));
  } else {
    cpSync(dist, out, { recursive: true });
    renameSync(join(out, "electron.exe"), join(out, "pico.exe"));
  }
  renameSync(built, join(resources, "app"));
  if (platform === "darwin")
    run("codesign", ["--force", "--deep", "--sign", "-", join(out, "pico.app")]);
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: { platform: { type: "string" }, version: { type: "string" }, out: { type: "string" } },
  });
  const { platform, version, out } = values;
  if (
    (platform !== "darwin" && platform !== "win32") ||
    version === undefined ||
    out === undefined
  ) {
    console.error(
      "usage: bun package-app.ts --platform <darwin|win32> --version <version> --out <dir>",
    );
    process.exit(64);
  }
  await packageApp({ platform, version, out: resolve(out) });
}
