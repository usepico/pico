import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Database, SQLiteError } from "bun:sqlite";
import * as Schema from "effect/Schema";
import type { simctl } from "./simctl.ts";

const Devices = Schema.fromJsonString(
  Schema.Struct({
    devices: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({ udid: Schema.String, state: Schema.String, dataPath: Schema.String }),
      ),
    ),
  }),
);

// A simulator start.ts made holds its own UDID in this file. A name proves nothing, and a clone of the
// simulator has another UDID.
const madeFile = (dataPath: string) => join(dataPath, "usepico-made");

const isOwn = async ({ udid, dataPath }: { readonly udid: string; readonly dataPath: string }) =>
  (await readFile(madeFile(dataPath), "utf8").catch(() => "")) === udid;

const listed = async (run: typeof simctl) =>
  Object.values(
    Schema.decodeSync(Devices)(await run("list", "devices", "available", "--json")).devices,
  ).flat();

const withUdid = async (run: typeof simctl, udid: string) => {
  const found = (await listed(run)).find((device) => device.udid === udid);
  if (found === undefined) throw new Error(`no available simulator has the UDID ${udid}`);
  return found;
};

const own = async (run: typeof simctl) => {
  for (const device of await listed(run)) if (await isOwn(device)) return device;
  const made = await withUdid(run, await run("create", "usepico", "iPhone 16 Pro"));
  await writeFile(madeFile(made.dataPath), made.udid);
  return made;
};

const hold = ({ udid, dataPath }: { readonly udid: string; readonly dataPath: string }) => {
  const lock = new Database(join(dataPath, "usepico.lock"), { create: true });
  try {
    lock.run("PRAGMA busy_timeout = 0");
    lock.run("PRAGMA locking_mode = EXCLUSIVE");
    lock.run("BEGIN EXCLUSIVE");
    lock.run("COMMIT");
  } catch (error) {
    lock.close();
    throw error instanceof SQLiteError && error.code === "SQLITE_BUSY"
      ? new Error(`another bun run mobile is already running in the simulator ${udid}`)
      : error;
  }
  return () => lock.close();
};

// Boots the simulator with that UDID, or start.ts's own when none is given. No other start.ts gets it
// until it is disposed of or this process ends.
export const heldSimulator = async (run: typeof simctl, given: string | undefined) => {
  const device = await (given === undefined ? own(run) : withUdid(run, given));
  const release = hold(device);
  if (device.state !== "Booted") await run("boot", device.udid);
  await run("bootstatus", device.udid);
  return { udid: device.udid, [Symbol.dispose]: release };
};
