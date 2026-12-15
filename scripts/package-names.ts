import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Violation } from "./check-deps.ts";
import { decodeManifest } from "./package-exports.ts";

export const scope = "@usepico/";

export const packageName = (dir: string): string => `${scope}${basename(dir)}`;

const nameRule = `a package directly under packages/ or plugins/ is named ${scope}<its directory> (the package name rule in scripts/check-deps.ts)`;

const manifestFile = /^(?:packages|plugins)\/[^/]+\/package\.json$/u;

// Built from parts so that this file never names the retired scope it looks for.
const retired = `@${"pico"}`;
const retiredScope = /@pic[o]\\?\//u;

export const packageNames = (root: string, files: ReadonlyArray<string>): Violation[] => {
  const violations: Violation[] = [];
  for (const file of files.toSorted()) {
    const text = readFileSync(join(root, file), "utf8");
    if (text.includes("\0")) {
      if (retiredScope.test(text))
        violations.push({
          kind: "oldScope",
          file,
          message: `${file} is a binary file that names a package in the retired ${retired} scope: ${nameRule}`,
        });
      continue;
    }
    if (manifestFile.test(file)) {
      const { name } = decodeManifest(text);
      const expected = packageName(dirname(file));
      if (name !== expected)
        violations.push({
          kind: "packageName",
          file,
          message: `${file} names the package ${name ?? "nothing"}, not ${expected}: ${nameRule}`,
        });
    }
    text.split("\n").forEach((line, at) => {
      if (retiredScope.test(line))
        violations.push({
          kind: "oldScope",
          file,
          message: `${file}:${at + 1} names a package in the retired ${retired} scope: ${nameRule}`,
        });
    });
  }
  return violations;
};
