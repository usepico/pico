import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import type { Violation } from "../check-deps.ts";
import { reaches } from "./module-reaches.ts";
import { sourceFile } from "./test-import-rules.ts";

// Packages that run only in an app or its page. A daemon plugin or package that imported one would
// bundle it into the daemon.
const owners: ReadonlyArray<{ readonly dir: string; readonly packages: ReadonlyArray<string> }> = [
  { dir: "plugins/ui/desktop/", packages: ["electron", "dockview"] },
  { dir: "plugins/ui/mobile/", packages: ["@capacitor"] },
  { dir: "plugins/ui/page/", packages: ["@effect/sql-sqlite-wasm", "@effect/wa-sqlite"] },
];

const problemIn = (file: string, specifier: string): string | undefined => {
  const owner = owners.find(({ packages }) =>
    packages.some((name) => specifier === name || specifier.startsWith(`${name}/`)),
  );
  return owner === undefined || file.startsWith(owner.dir)
    ? undefined
    : `only code under ${owner.dir} uses ${owner.packages.join(" and ")} (the owner table in scripts/imports/package-owners.ts)`;
};

const Dependencies = Schema.Record(Schema.String, Schema.Unknown);
const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      dependencies: Schema.optional(Dependencies),
      devDependencies: Schema.optional(Dependencies),
      peerDependencies: Schema.optional(Dependencies),
      optionalDependencies: Schema.optional(Dependencies),
    }),
  ),
);

export const ownedPackageReaches = (root: string, files: ReadonlyArray<string>): Violation[] =>
  files.toSorted().flatMap((file): Violation[] => {
    if (!file.endsWith("package.json") && !sourceFile.test(file)) return [];
    const text = readFileSync(join(root, file), "utf8");
    if (file.endsWith("package.json")) {
      const manifest = decodeManifest(text);
      return [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
        manifest.optionalDependencies,
      ]
        .flatMap((dependencies) => Object.keys(dependencies ?? {}))
        .flatMap((name) => {
          const problem = problemIn(file, name);
          return problem === undefined
            ? []
            : [
                {
                  kind: "ownedDependency",
                  file,
                  message: `${file} depends on ${name}: ${problem}`,
                },
              ];
        });
    }
    return reaches(text, file.endsWith(".tsx")).flatMap(({ specifier, line }) => {
      const problem = problemIn(file, specifier);
      return problem === undefined
        ? []
        : [
            {
              kind: "ownedImport",
              file,
              line,
              specifier,
              message: `${file}:${line} imports ${specifier}: ${problem}`,
            },
          ];
    });
  });
