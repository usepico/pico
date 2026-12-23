import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Violation } from "../check-deps.ts";
import { reaches } from "./module-reaches.ts";
import { importTargets, publishedIn } from "./package-exports.ts";
import { packageName } from "./package-names.ts";

const apiRule =
  "a plugin's /api entry reaches only effect, @usepico/kernel-api, @usepico/ui/client and other plugins' /api entries, so a plugin that imports it bundles no other package (the api rule in scripts/check-deps.ts)";

const moduleFile = /\.[cm]?[jt]sx?$/u;

// @usepico/ui/client holds the contracts a UI plugin's /api entry declares its Features and hooks with.
const sharedImport = /^(?:(?:effect|@usepico\/kernel-api)(?:\/|$)|@usepico\/ui\/client$)/u;

// Another plugin's /api entry is checked as an entry of its own, so the walk stops there.
export const apiReaches = (root: string, files: ReadonlyArray<string>): Violation[] => {
  const published = publishedIn(root);
  const resolveImports = importTargets(root, []);
  const violations: Violation[] = [];
  const reported = new Set<string>();
  const plugins = files
    .filter((file) => /^plugins\/[^/]+\/package\.json$/u.test(file))
    .map(dirname);
  const apiEntries = plugins.map((dir) => `${packageName(dir)}/api`);
  const allowed = (specifier: string) =>
    sharedImport.test(specifier) ||
    apiEntries.some((entry) => specifier === entry || specifier.startsWith(`${entry}/`));
  const entries = plugins.flatMap((dir) => published(dir).entries.get("./api") ?? []);
  for (const entry of entries.toSorted()) {
    const seen = new Set([entry]);
    const queue: Array<{ readonly file: string; readonly via: ReadonlyArray<string> }> = [
      { file: entry, via: [entry] },
    ];
    for (const { file, via } of queue) {
      if (!existsSync(join(root, file))) continue;
      const source = readFileSync(join(root, file), "utf8");
      for (const found of reaches(source, file.endsWith("x"))) {
        if (allowed(found.specifier)) continue;
        const targets = found.specifier.startsWith(".")
          ? resolveImports(file, found.specifier)
          : [];
        if (targets.length === 0) {
          const key = `${file}:${found.line}:${found.specifier}`;
          if (reported.has(key)) continue;
          reported.add(key);
          violations.push({
            kind: "apiReach",
            file,
            line: found.line,
            specifier: found.specifier,
            message: `${file}:${found.line} imports ${found.specifier}, which ${entry} reaches (${[...via, found.specifier].join(" -> ")}): ${apiRule}`,
          });
          continue;
        }
        for (const next of targets) {
          if (seen.has(next) || !moduleFile.test(next)) continue;
          seen.add(next);
          queue.push({ file: next, via: [...via, next] });
        }
      }
    }
  }
  return violations;
};
