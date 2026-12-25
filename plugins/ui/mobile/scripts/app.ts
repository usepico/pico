import { join } from "node:path";
import { build } from "./build.ts";
import { capacitorEnv } from "./capacitor-env.ts";

export const bundleId = "com.usepico.pico";

const mobile = join(import.meta.dirname, "..");

const ran = async (command: ReadonlyArray<string>, env: Record<string, string> = {}) => {
  const child = Bun.spawn([...command], {
    cwd: mobile,
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${command[0]} exited with code ${code}`);
};

// Builds the page and the app around it for the simulator, and answers the app's path.
export const buildApp = async (simulator: string) => {
  await build(join(mobile, "dist/page"));
  const cli = Bun.resolveSync("@capacitor/cli/bin/capacitor", mobile);
  await ran([process.execPath, "--bun", cli, "sync", "ios"], capacitorEnv);
  const derived = join(mobile, "dist/ios");
  await ran([
    "xcodebuild",
    "-quiet",
    "-project",
    "ios/App/App.xcodeproj",
    "-scheme",
    "App",
    "-destination",
    `id=${simulator}`,
    "-derivedDataPath",
    derived,
    "build",
  ]);
  return join(derived, "Build/Products/Debug-iphonesimulator/App.app");
};
