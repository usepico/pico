// @effect-diagnostics globalDate:off nodeBuiltinImport:off
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const say = (line: string) => process.stdout.write(`${line}\n`);
const loopDir = join(import.meta.dirname, "..");
const trials = 3000;
const defaultSeed = "1";

const tear = (args: ReadonlyArray<string>) => {
  const started = Date.now();
  const { status, signal, error, stdout, stderr } = spawnSync(
    "bun",
    [
      "--bun",
      join(loopDir, "node_modules/.bin/tear"),
      "test",
      "test/interrupt-vs-send.tear.ts",
      ...args,
    ],
    { cwd: loopDir, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  const raw = `${stdout ?? ""}${stderr ?? ""}`;
  const token = /^ +replay: .*--replay (tpbt1_\S+)/mu.exec(raw)?.[1];
  // tear prints a replay command that needs its own binary on the path, and tokens of passing trials that
  // reproduce nothing that failed. With a failing token this script prints the replay command itself; without
  // one, tear's own line stays, since it is the only replay there is.
  const output =
    token === undefined
      ? raw
      : raw.replace(/ +witness: .*\n?/gu, "\n").replace(/^ +replay: .*\n?/gmu, "");
  const how =
    error !== undefined
      ? `could not start bun: ${error.message}`
      : signal !== null
        ? `was killed by ${signal}`
        : `exited with status ${status}`;
  return { status: status ?? 1, output, seconds, token, how };
};

const [flag, replayToken] = process.argv.slice(2);
if (flag === "--replay") {
  if (replayToken === undefined) throw new Error("usage: bun run tear:loop [--replay <token>]");
  const { status, output, how } = tear(["--test", "interrupt-vs-send", "--replay", replayToken]);
  say(output);
  if (status !== 0 && output.trim() === "") say(`tear: ${how}`);
  process.exit(status);
}

const given = process.env["PICO_PROPERTY_SEED"]?.trim();
const seed = given === undefined || given === "" ? defaultSeed : given;
if (!/^\d+$/u.test(seed) || BigInt(seed) >= 1n << 64n)
  throw new Error(`PICO_PROPERTY_SEED must be a whole number below 2^64, got "${seed}"`);
say(
  `tear: ${trials} trials of interrupt-vs-send with seed ${seed}${given === undefined || given === "" ? " (the default; set PICO_PROPERTY_SEED to change it)" : " (PICO_PROPERTY_SEED)"}`,
);
const { status, output, seconds, token, how } = tear([
  "--schedule",
  "random",
  "--seed",
  seed,
  "--runs",
  String(trials),
]);
say(output);
const failedAt = / (\d+)\/(\d+) passed, 1 failed/u.exec(output)?.[2];
if (status === 0) say(`tear: ${trials} trials passed in ${seconds} s`);
else if (token !== undefined)
  say(
    `tear: trial ${failedAt} of ${trials} failed, after ${seconds} s. To replay it, run this in a checkout of the same commit:\n  bun run tear:loop --replay ${token}`,
  );
else say(`tear: ${how} after ${seconds} s`);
process.exit(status);
