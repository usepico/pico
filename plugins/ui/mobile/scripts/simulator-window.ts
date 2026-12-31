import { existsSync } from "node:fs";
import { join } from "node:path";

// The argv of the `open` command that shows the window of a simulator, or undefined when the selected
// Xcode has no app for it. Xcode before 27 ships Simulator.app in Contents/Developer/Applications. Xcode
// 27 ships DeviceHub.app in Contents/Applications instead, which opens a device window from a devices://device/open?id= URL.
export const simulatorWindow = (developerDir: string, udid: string): Array<string> | undefined => {
  const simulator = join(developerDir, "Applications", "Simulator.app");
  if (existsSync(simulator)) return ["open", "-a", simulator, "--args", "-CurrentDeviceUDID", udid];
  const deviceHub = join(developerDir, "..", "Applications", "DeviceHub.app");
  if (existsSync(deviceHub)) return ["open", "-a", deviceHub, `devices://device/open?id=${udid}`];
  return undefined;
};
