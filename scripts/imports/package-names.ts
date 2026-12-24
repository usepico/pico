import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Violation } from "../check-deps.ts";
import { decodeManifest } from "./package-exports.ts";

export const scope = "@usepico/";

// plugins/ui/page is @usepico/ui-page: the directories below packages/ or plugins/, joined.
export const packageName = (dir: string): string => `${scope}${dir.split("/").slice(1).join("-")}`;

const nameRule = `a package directly under packages/ or plugins/, the front end apps share in plugins/ui/page, or an app in plugins/ui/desktop or plugins/ui/mobile, is named ${scope}<its directories below packages/ or plugins/, joined with -> (the package name rule in scripts/check-deps.ts)`;

const manifestFile =
  /^(?:(?:packages|plugins)\/[^/]+|plugins\/ui\/(?:page|desktop|mobile))\/package\.json$/u;

export const packageNames = (root: string, files: ReadonlyArray<string>): Violation[] => {
  const violations: Violation[] = [];
  for (const file of files.filter((file) => manifestFile.test(file)).toSorted()) {
    const { name } = decodeManifest(readFileSync(join(root, file), "utf8"));
    const expected = packageName(dirname(file));
    if (name !== expected)
      violations.push({
        kind: "packageName",
        file,
        message: `${file} names the package ${name ?? "nothing"}, not ${expected}: ${nameRule}`,
      });
  }
  return violations;
};
