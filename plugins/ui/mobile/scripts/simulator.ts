import * as Schema from "effect/Schema";

const Devices = Schema.fromJsonString(
  Schema.Struct({
    devices: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({ udid: Schema.String, name: Schema.String, state: Schema.String }),
      ),
    ),
  }),
);

export const simctl = async (...args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["xcrun", "simctl", ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`simctl ${args[0]} exited with code ${code}: ${stderr.trim()}`);
  return stdout.trim();
};

// The simulator start.ts makes for itself, and finds again by this name.
const own = "usepico";

// Boots the simulator with that UDID, or start.ts's own when none is given, and answers its UDID.
export const bootedSimulator = async (given: string | undefined) => {
  const listed = Schema.decodeSync(Devices)(await simctl("list", "devices", "available", "--json"));
  const devices = Object.values(listed.devices).flat();
  const found = devices.find(({ udid, name }) =>
    given === undefined ? name === own : udid === given,
  );
  if (found === undefined && given !== undefined)
    throw new Error(`no available simulator has the UDID ${given}`);
  const udid = found?.udid ?? (await simctl("create", own, "iPhone 16 Pro"));
  if (found?.state !== "Booted") await simctl("boot", udid);
  await simctl("bootstatus", udid);
  return udid;
};
