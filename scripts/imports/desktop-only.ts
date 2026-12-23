import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import type { Violation } from "../check-deps.ts";
import { reaches } from "./module-reaches.ts";
import { sourceFile } from "./test-import-rules.ts";

const desktopDir = "plugins/ui/desktop/";

// Electron and the browser database run only in the desktop app; a daemon plugin or package that
// imported one would bundle it into the daemon.
const desktopOnly = /^(?:electron|@effect\/sql-sqlite-wasm|@effect\/wa-sqlite)(?:\/|$)/u;

const desktopRule = `only code under ${desktopDir} uses electron, @effect/sql-sqlite-wasm and @effect/wa-sqlite (the desktop-only rule in scripts/check-deps.ts)`;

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

export const desktopOnlyReaches = (root: string, files: ReadonlyArray<string>): Violation[] =>
  files
    .filter((file) => !file.startsWith(desktopDir))
    .toSorted()
    .flatMap((file): Violation[] => {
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
          .filter((name) => desktopOnly.test(name))
          .map((name) => ({
            kind: "desktopDependency",
            file,
            message: `${file} depends on ${name}: ${desktopRule}`,
          }));
      }
      if (!sourceFile.test(file)) return [];
      return reaches(text, file.endsWith(".tsx"))
        .filter(({ specifier }) => desktopOnly.test(specifier))
        .map(({ specifier, line }) => ({
          kind: "desktopImport",
          file,
          line,
          specifier,
          message: `${file}:${line} imports ${specifier}: ${desktopRule}`,
        }));
    });
