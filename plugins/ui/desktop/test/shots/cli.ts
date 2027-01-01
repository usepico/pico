// Takes the pictures of the plugins' READMEs from the real desktop app, and writes them where the READMEs
// link them, or with --check compares them with the committed ones. Usage:
//   bun run readme-shots [plugin ...] [--check] [--out <dir>] [--report <file>]
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../electron.ts";
import { FirstParty } from "../pico.ts";
import { problemsIn, replacing, reportOf, type Row, verdictOf } from "./compare.ts";
import { known } from "./index.ts";
import { decode } from "./png.ts";
import { takeShots } from "./take.ts";

const root = `${import.meta.dirname}/../../../../..`;
const say = (text: string) => process.stderr.write(`${text}\n`);

const flag = (name: string) => {
  const at = Bun.argv.indexOf(name);
  return at === -1 ? undefined : Bun.argv[at + 1];
};
const check = Bun.argv.includes("--check");
const out = flag("--out");
const reportFile = flag("--report");
const valued = ["--out", "--report"];
const wanted = Bun.argv
  .slice(2)
  .filter((word, at, all) => !word.startsWith("--") && !valued.includes(all[at - 1] ?? ""));

const report = async (text: string) => {
  if (reportFile !== undefined) await Bun.write(reportFile, `${text}\n`);
};

const names = known.map(({ plugin }) => plugin);
const unknown = wanted.filter((name) => !names.includes(name));
if (unknown.length > 0) {
  say(
    `No pictures are defined for ${unknown.join(", ")}. Plugins with pictures: ${names.join(", ")}.`,
  );
  process.exit(2);
}

const selected = known.filter(({ plugin }) => wanted.length === 0 || wanted.includes(plugin));
const taken = await Effect.runPromise(
  takeShots(selected).pipe(Effect.provide(Layer.mergeAll(BuiltApp.layer, FirstParty.layer))),
).catch(async (error: unknown) => {
  const text = `Could not take the pictures, so none was compared: ${error instanceof Error ? error.message : String(error)}`;
  say(text);
  await report(text);
  process.exit(2);
});

const rows: Array<Row> = [];
const written: Array<string> = [];
for (const outcome of taken) {
  const { path } = outcome;
  if ("failed" in outcome) {
    rows.push({ path, verdict: { _tag: "Failed", reason: outcome.failed } });
    process.stdout.write(`${path}  Failed\n`);
    continue;
  }
  const { png } = outcome;
  const file = Bun.file(`${root}/${path}`);
  const committed = (await file.exists()) ? new Uint8Array(await file.arrayBuffer()) : undefined;
  const verdict = verdictOf(committed, png);
  rows.push({ path, verdict });
  const { width, height } = decode(png);
  process.stdout.write(`${path}  ${width}x${height}  ${png.length} bytes  ${verdict._tag}\n`);
  if (out !== undefined) await Bun.write(`${out}/${path}`, png);
  if (!check && verdict._tag !== "Same") {
    await Bun.write(file, png);
    written.push(path);
  }
}

const failed = rows.some(({ verdict }) => verdict._tag === "Failed");
const text = reportOf(check ? rows : rows.filter(({ verdict }) => verdict._tag === "Failed"));
if (failed || (check && text !== "")) {
  say(text);
  await report(text);
  process.exit(1);
}
if (written.length > 0 && process.platform !== "linux")
  say(
    `\nThese pictures come from ${process.platform}, which draws text differently from the GitHub runner, so do not commit them:\n${problemsIn(rows)}\n\n${replacing}`,
  );
