import { mkdir } from "node:fs/promises";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { simulatorWindow } from "@usepico/ui-mobile/simulator-window";

const udid = "2382080A-FFA3-478C-B890-0A03E10CB522";

it.effect(
  "opens the window app of the selected Xcode: Simulator.app, or DeviceHub.app of Xcode 27",
  () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const developer = `${dir}/Xcode.app/Contents/Developer`;
      yield* Effect.promise(() => mkdir(developer, { recursive: true }));
      expect(simulatorWindow(developer, udid)).toBeUndefined();

      yield* Effect.promise(() =>
        mkdir(`${dir}/Xcode.app/Contents/Applications/DeviceHub.app`, { recursive: true }),
      );
      expect(simulatorWindow(developer, udid)).toStrictEqual([
        "open",
        "-a",
        `${dir}/Xcode.app/Contents/Applications/DeviceHub.app`,
        `devices://device/open?id=${udid}`,
      ]);

      yield* Effect.promise(() =>
        mkdir(`${developer}/Applications/Simulator.app`, { recursive: true }),
      );
      expect(simulatorWindow(developer, udid)).toStrictEqual([
        "open",
        "-a",
        `${developer}/Applications/Simulator.app`,
        "--args",
        "-CurrentDeviceUDID",
        udid,
      ]);
    }),
);
