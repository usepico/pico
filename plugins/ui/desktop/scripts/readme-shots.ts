// Takes the pictures of the plugins' READMEs from the real desktop app, and writes them where the READMEs
// link them, or with --check compares them with the committed ones. Usage:
//   bun run readme-shots [plugin ...] [--check] [--out <dir>] [--report <file>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { FirstParty } from "../test/pico.ts";
import { known } from "../test/shots/index.ts";
import { takeShots } from "../test/shots/take.ts";
import { problemsIn, replacing, type Row, verdictOf } from "./readme-shots/compare.ts";
import { decode } from "./readme-shots/png.ts";

const root = join(import.meta.dirname, "../../../..");

const flag = (name: string) => {
  const at = Bun.argv.indexOf(name);
  return at === -1 ? undefined : Bun.argv[at + 1];
};
const check = Bun.argv.includes("--check");
const out = flag("--out");
const reportFile = flag("--report");
const wanted = Bun.argv
  .slice(2)
  .filter(
    (word, at, all) => !word.startsWith("--") && !["--out", "--report"].includes(all[at - 1] ?? ""),
  );

const names = known.map(({ plugin }) => plugin);
const unknown = wanted.filter((name) => !names.includes(name));
if (unknown.length > 0) {
  console.error(
    `No pictures are defined for ${unknown.join(", ")}. Plugins with pictures: ${names.join(", ")}.`,
  );
  process.exit(2);
}

const report = (text: string) => {
  if (reportFile !== undefined) writeFileSync(reportFile, `${text}\n`);
};

const selected = known.filter(({ plugin }) => wanted.length === 0 || wanted.includes(plugin));
const taken = await Effect.runPromise(
  takeShots(selected).pipe(Effect.provide(Layer.mergeAll(BuiltApp.layer, FirstParty.layer))),
).catch((error: unknown) => {
  const text = `Could not take the pictures, so none was compared: ${error instanceof Error ? error.message : String(error)}`;
  console.error(text);
  report(text);
  process.exit(2);
});

const rows: Array<Row> = [];
const preview: Array<string> = [];
for (const { path, png } of taken) {
  const file = join(root, path);
  const committed = existsSync(file) ? readFileSync(file) : undefined;
  const verdict = verdictOf(committed, png);
  rows.push({ path, verdict });
  const { width, height } = decode(png);
  process.stdout.write(`${path}  ${width}x${height}  ${png.length} bytes  ${verdict._tag}\n`);
  if (out !== undefined) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), png);
  }
  if (!check && verdict._tag !== "Same") {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, png);
    preview.push(path);
  }
}

const problems = problemsIn(rows);
if (check) {
  if (problems === "") process.exit(0);
  const text = `These README pictures do not match the app:\n\n${problems}\n\n${replacing}`;
  console.error(text);
  report(text);
  process.exit(1);
}
if (preview.length > 0 && process.platform !== "linux")
  console.warn(
    `\nThese pictures come from ${process.platform}, which draws text differently from the GitHub runner, so do not commit them:\n${problems}\n\n${replacing}`,
  );
