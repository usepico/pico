import { cp, mkdir } from "node:fs/promises";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { heldSimulator } from "@usepico/ui-mobile/simulator";

// A simctl with booted simulators named usepico that somebody else made, each with a data directory.
const simctlIn = async (dir: string, others: ReadonlyArray<string>) => {
  const devices: Array<{ udid: string; name: string; state: string; dataPath: string }> = [];
  const calls: Array<string> = [];
  const add = async (udid: string, name: string, state: string) => {
    const dataPath = `${dir}/${udid}`;
    await mkdir(dataPath, { recursive: true });
    devices.push({ udid, name, state, dataPath });
  };
  for (const udid of others) await add(udid, "usepico", "Booted");
  const simctl = async (...[command = "", name = "", ...rest]: ReadonlyArray<string>) => {
    if (command === "list") return JSON.stringify({ devices: { "iOS 18.3": devices } });
    calls.push([command, name, ...rest].join(" "));
    if (command !== "create") return "";
    const udid = `made-${devices.length}`;
    await add(udid, name, "Shutdown");
    return udid;
  };
  return { simctl, calls };
};

it.effect(
  "makes a simulator of its own beside others with its name, a clone of its own included, and finds that one again",
  () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* Effect.promise(async () => {
        const { simctl, calls } = await simctlIn(dir, ["theirs"]);
        const started = async () => {
          using held = await heldSimulator(simctl, undefined);
          return held.udid;
        };
        expect(await started()).toBe("made-1");
        expect(calls).toStrictEqual([
          "create usepico iPhone 16 Pro",
          "boot made-1",
          "bootstatus made-1",
        ]);
        expect(await started()).toBe("made-1");

        await cp(`${dir}/made-1`, `${dir}/clone`, { recursive: true });
        const cloned = await simctlIn(dir, ["clone"]);
        using held = await heldSimulator(cloned.simctl, undefined);
        expect(held.udid).not.toBe("clone");
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "refuses a simulator another start runs in, before it touches it, and gets it once that start ended",
  () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* Effect.promise(async () => {
        const { simctl, calls } = await simctlIn(dir, ["given"]);
        {
          using _first = await heldSimulator(simctl, "given");
          calls.length = 0;
          await expect(heldSimulator(simctl, "given")).rejects.toThrow("already running");
          expect(calls).toStrictEqual([]);
        }
        using again = await heldSimulator(simctl, "given");
        expect(again.udid).toBe("given");
      });
    }).pipe(Effect.scoped),
);

it("uses no simulator when the one it was given does not exist", async () => {
  const simctl = async () => JSON.stringify({ devices: {} });
  await expect(heldSimulator(simctl, "gone")).rejects.toThrow("no available simulator");
});
