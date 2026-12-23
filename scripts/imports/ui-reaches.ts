import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Violation } from "../check-deps.ts";
import { reaches } from "./module-reaches.ts";
import { importTargets, publishedIn } from "./package-exports.ts";
import { sourceFile, testFile } from "./test-import-rules.ts";

const uiRule =
  "a plugin's ./ui entry and the window's views reach pico/server only through Daemon from @usepico/ui/client and keep their data in Query and Command services; the window's page/service/ code owns the connection, the worker and the device database (the ui rule in scripts/check-deps.ts)";

const aliasProblem =
  "the ui rule does not follow package.json \"imports\" aliases, so a plugin's ./ui entry and the window's views import their modules by relative path or package name (the ui rule in scripts/check-deps.ts)";

const moduleFile = /\.[cm]?[jt]sx?$/u;

const bannedImport =
  /^(?:(?:@usepico\/server|@usepico\/ui-desktop|@effect\/sql-sqlite-wasm|@effect\/wa-sqlite)(?:\/|$)|effect\/(?:sql|socket|persistence)\/)/u;

const page = "plugins/ui/desktop/src/page/";
const bannedFile = (file: string) =>
  file.startsWith(`${page}service/`) || file === `${page}worker.ts`;

const isView = (file: string) =>
  file.startsWith(`${page}view/`) && sourceFile.test(file) && !testFile.test(file);

// Walks every module a plugin's ./ui entry or a view of the window reaches, through relative
// imports and the entries of workspace plugins, so a local module cannot pass a banned one on.
export const uiReaches = (root: string, files: ReadonlyArray<string>): Violation[] => {
  const published = publishedIn(root);
  const packages = files
    .filter((file) => file.startsWith("plugins/") && file.endsWith("/package.json"))
    .map(dirname);
  const resolveImports = importTargets(root, packages);
  const entries = [
    ...packages.flatMap((dir) => published(dir).entries.get("./ui") ?? []),
    ...files.filter(isView),
  ];
  const violations: Violation[] = [];
  const reported = new Set<string>();
  for (const entry of entries.toSorted()) {
    const seen = new Set([entry]);
    const queue: Array<{ readonly file: string; readonly via: ReadonlyArray<string> }> = [
      { file: entry, via: [entry] },
    ];
    for (const { file, via } of queue) {
      if (!existsSync(join(root, file))) continue;
      const source = readFileSync(join(root, file), "utf8");
      for (const found of reaches(source, file.endsWith("x"))) {
        const targets = resolveImports(file, found.specifier);
        const problem = found.specifier.startsWith("#")
          ? aliasProblem
          : bannedImport.test(found.specifier) || targets.some(bannedFile)
            ? uiRule
            : undefined;
        if (problem !== undefined) {
          const key = `${file}:${found.line}:${found.specifier}`;
          if (reported.has(key)) continue;
          reported.add(key);
          violations.push({
            kind: "uiReach",
            file,
            line: found.line,
            specifier: found.specifier,
            message: `${file}:${found.line} imports ${found.specifier}, which ${entry} reaches (${[...via, found.specifier].join(" -> ")}): ${problem}`,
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
