// Builds the plugin packages in the directories its arguments name, one after another, into
// <out>/<package>/<version>/, and prints the version of each package as JSON.
import { join } from "node:path";
import { buildPlugin } from "../build-plugin.ts";
import { manifest } from "../bundle/bundle-inputs.ts";

const [out = "", ...dirs] = process.argv.slice(2);

const versions: Record<string, string> = {};
for (const dir of dirs) {
  const name = String(manifest(join(dir, "package.json")).name);
  versions[name] = (await buildPlugin(dir, join(out, name))).version;
}
console.log(JSON.stringify(versions));
