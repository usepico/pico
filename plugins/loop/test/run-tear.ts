// @effect-diagnostics globalDate:off nodeBuiltinImport:off
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const say = (line: string) => process.stdout.write(`${line}\n`);
const loopDir = join(import.meta.dirname, "..");
const trials = 3000;
const defaultSeed = "1";

const tear = (args: ReadonlyArray<string>) => {
  const started = Date.now();
  const { status, stdout, stderr } = spawnSync(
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
  // tear prints a replay command that needs its own binary on the path, and tokens of passing trials that
  // reproduce nothing that failed. This script prints the failing token's command itself.
  const output = `${stdout}${stderr}`
    .replace(/ +witness: .*\n?/gu, "\n")
    .replace(/^ +replay: .*\n?/gmu, "");
  const token = /^ +replay: .*--replay (tpbt1_\S+)/mu.exec(`${stdout}${stderr}`)?.[1];
  return { status: status ?? 1, output, seconds, token };
};

const [flag, replayToken] = process.argv.slice(2);
if (flag === "--replay") {
  if (replayToken === undefined) throw new Error("usage: bun run tear:loop [--replay <token>]");
  const { status, output } = tear(["--test", "interrupt-vs-send", "--replay", replayToken]);
  say(output);
  process.exit(status);
}

const given = process.env["PICO_PROPERTY_SEED"]?.trim();
const seed = given === undefined || given === "" ? defaultSeed : given;
if (!/^\d+$/u.test(seed) || BigInt(seed) >= 1n << 64n)
  throw new Error(`PICO_PROPERTY_SEED must be a whole number below 2^64, got "${seed}"`);
say(
  `tear: ${trials} trials of interrupt-vs-send with seed ${seed}${given === undefined || given === "" ? " (the default; set PICO_PROPERTY_SEED to change it)" : " (PICO_PROPERTY_SEED)"}`,
);
const { status, output, seconds, token } = tear([
  "--schedule",
  "random",
  "--seed",
  seed,
  "--runs",
  String(trials),
  "--no-shrink",
]);
say(output);
const failedAt = / (\d+)\/(\d+) passed, 1 failed/u.exec(output)?.[2];
if (status === 0) say(`tear: ${trials} trials passed in ${seconds} s`);
else if (token !== undefined)
  say(
    `tear: trial ${failedAt} of ${trials} failed, after ${seconds} s. To replay it, run this in a checkout:\n  bun run tear:loop --replay ${token}`,
  );
else say(`tear: exited with status ${status} after ${seconds} s`);
process.exit(status);
