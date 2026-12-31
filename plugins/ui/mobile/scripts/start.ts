// Builds the phone app, runs it in a simulator, and until stopped keeps telling it where the home's pico
// is. Usage: bun run mobile -- [--home <dir>] [--simulator <udid>] [--background]
import { join } from "node:path";
import { parseArgs } from "node:util";
import { launchFrom } from "@usepico/ui-page/home";
import { homeFilePath } from "../src/home-file.ts";
import { buildApp, bundleId } from "./app.ts";
import { mirrorHome, mirrorHomeUntil } from "./home-mirror.ts";
import { simctl } from "./simctl.ts";
import { simulatorWindow } from "./simulator-window.ts";
import { heldSimulator } from "./simulator.ts";

const showWindow = (simulator: string) => {
  const developer = Bun.spawnSync(["xcode-select", "-p"]).stdout.toString().trim();
  const command = simulatorWindow(developer, simulator);
  if (command === undefined)
    return console.error(
      `mobile: no Simulator.app or DeviceHub.app in ${developer}, so no simulator window opens`,
    );
  const opened = Bun.spawnSync(command);
  if (!opened.success)
    console.error(`mobile: ${command[0]} failed: ${opened.stderr.toString().trim()}`);
};

const start = async () => {
  const args = Bun.argv.slice(2);
  const { values } = parseArgs({
    args,
    options: {
      home: { type: "string" },
      simulator: { type: "string" },
      // Opens no simulator window.
      background: { type: "boolean" },
    },
  });
  const launch = launchFrom(args, process.env, process.platform);
  if (launch._tag === "NoHome") throw new Error(launch.problem);

  using held = await heldSimulator(simctl, values.simulator);
  const simulator = held.udid;
  const app = await buildApp(simulator);
  // Stopped first, so the app that runs with one home's stored data never reads the file of another.
  await simctl("terminate", simulator, bundleId).catch(() => {});
  await simctl("install", simulator, app);
  const container = await simctl("get_app_container", simulator, bundleId, "data");
  const file = join(container, homeFilePath);
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => stop.abort());
  await mirrorHome(launch.serverDir, file);
  const mirroring = mirrorHomeUntil(stop.signal, launch.serverDir, file);
  try {
    await simctl("launch", simulator, bundleId);
    if (values.background !== true) showWindow(simulator);
    process.stdout.write(
      `pico runs in the simulator ${simulator}, on the pico at ${launch.serverDir}\n`,
    );
    await mirroring;
  } finally {
    stop.abort();
    await mirroring;
  }
};

await start().catch((error: unknown) => {
  console.error(`mobile: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
