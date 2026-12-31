import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Violation } from "../check-deps.ts";
import { reaches } from "./module-reaches.ts";
import { importTargets, picoName } from "./package-exports.ts";
import { sourceFile, testFile } from "./test-import-rules.ts";

// pico-runtime and its daemon import every plugin at run time, so their modules reach no plugin,
// not even through another module, except the entries listed here: usepico pair uses the client of the
// pico that runs, the shape of pico/devices/offer and, for --relay, of pico/settings/get and save.
// What those entries import is not followed. Their tests may use a plugin's client.
const pluginFreeDirs: Readonly<Record<string, ReadonlyArray<string>>> = {
  "packages/runtime/": ["@usepico/server/client", "@usepico/devices/api", "@usepico/settings/api"],
  "packages/daemon/": [],
};
const pluginFreeRule = (dir: string) => {
  const entries = pluginFreeDirs[dir] ?? [];
  return `code under ${dir} reaches no plugin${entries.length === 0 ? "" : ` but ${new Intl.ListFormat("en").format(entries)}`} (the plugin-free rule in scripts/check-deps.ts)`;
};

// What the layer table in scripts/check-deps.ts knows about a package name and a file.
interface Rules {
  readonly isPlugin: (name: string) => boolean;
  readonly isHelperFile: (file: string) => boolean;
}

export const pluginReaches = (
  root: string,
  files: ReadonlyArray<string>,
  { isPlugin, isHelperFile }: Rules,
): Violation[] => {
  const resolveImports = importTargets(
    root,
    files.filter((file) => file.endsWith("/package.json")).map(dirname),
  );
  const reachesOf = (file: string) =>
    existsSync(join(root, file))
      ? reaches(readFileSync(join(root, file), "utf8"), file.endsWith(".tsx"))
      : [];
  const violations: Violation[] = [];
  for (const file of files.toSorted()) {
    const dir = Object.keys(pluginFreeDirs).find((free) => file.startsWith(free));
    if (dir === undefined || !sourceFile.test(file) || testFile.test(file)) continue;
    if (isHelperFile(file)) continue;
    const allowed = pluginFreeDirs[dir] ?? [];
    for (const reach of reachesOf(file)) {
      const chain = [file];
      const seen = new Set(chain);
      const queue: Array<{
        readonly from: string;
        readonly specifier: string;
        readonly via: ReadonlyArray<string>;
      }> = [{ from: file, specifier: reach.specifier, via: chain }];
      for (const { from, specifier, via } of queue) {
        if (allowed.includes(specifier)) continue;
        const targets = resolveImports(from, specifier);
        const named = picoName(specifier);
        const plugin =
          named !== undefined && isPlugin(named)
            ? specifier
            : targets.find((target) => target.startsWith("plugins/"));
        if (plugin !== undefined) {
          const path = [...via, plugin].join(" -> ");
          violations.push({
            kind: "pluginReach",
            file,
            line: reach.line,
            specifier: reach.specifier,
            message: `${file}:${reach.line} imports ${reach.specifier}, which reaches ${plugin} (${path}): ${pluginFreeRule(dir)}`,
          });
          break;
        }
        for (const target of targets) {
          if (seen.has(target) || !sourceFile.test(target)) continue;
          seen.add(target);
          for (const next of reachesOf(target))
            queue.push({ from: target, specifier: next.specifier, via: [...via, target] });
        }
      }
    }
  }
  return violations;
};
