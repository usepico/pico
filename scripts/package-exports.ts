import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import * as Schema from "effect/Schema";

export type ExportTarget =
  | string
  | null
  | ReadonlyArray<ExportTarget>
  | { readonly [condition: string]: ExportTarget };
const ExportTarget: Schema.Codec<ExportTarget> = Schema.Union([
  Schema.String,
  Schema.Null,
  Schema.Array(Schema.suspend(() => ExportTarget)),
  Schema.Record(
    Schema.String,
    Schema.suspend(() => ExportTarget),
  ),
]);
const Manifest = Schema.Struct({
  name: Schema.optional(Schema.String),
  exports: Schema.optional(ExportTarget),
  imports: Schema.optional(Schema.Unknown),
  version: Schema.optional(Schema.Unknown),
});
type Manifest = typeof Manifest.Type;
export const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

const isTargetList = (target: ExportTarget): target is ReadonlyArray<ExportTarget> =>
  Array.isArray(target);

export const targetFiles = (target: ExportTarget): ReadonlyArray<string> =>
  target === null
    ? []
    : typeof target === "string"
      ? [target]
      : isTargetList(target)
        ? target.flatMap(targetFiles)
        : Object.values(target).flatMap(targetFiles);

// "exports" is one target for ".", or a map whose keys all start with "." from subpath to target.
export const exportEntries = (
  exports: ExportTarget,
): ReadonlyArray<readonly [string, ExportTarget]> => {
  if (exports === null || typeof exports === "string" || isTargetList(exports))
    return [[".", exports]];
  const keys = Object.keys(exports);
  return keys.length > 0 && keys.every((key) => key.startsWith("."))
    ? Object.entries(exports)
    : [[".", exports]];
};

export const picoName = (specifier: string): string | undefined =>
  /^@usepico\/[^/]+/u.exec(specifier)?.[0];

export type Published = {
  readonly name: string | undefined;
  readonly entries: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly subpaths: ReadonlySet<string>;
  readonly files: ReadonlySet<string>;
};

export const publishedIn = (root: string): ((pkg: string) => Published) => {
  const publishedCache = new Map<string, Published>();
  return (pkg) => {
    const cached = publishedCache.get(pkg);
    if (cached !== undefined) return cached;
    const path = join(root, pkg, "package.json");
    const manifest: Manifest = existsSync(path) ? decodeManifest(readFileSync(path, "utf8")) : {};
    const entries = (manifest.exports === undefined ? [] : exportEntries(manifest.exports)).map(
      ([subpath, target]) =>
        [
          subpath,
          targetFiles(target).map((file) => relative(root, resolve(root, pkg, file))),
        ] as const,
    );
    const published = {
      name: manifest.name,
      entries: new Map(entries),
      subpaths: new Set(
        entries.flatMap(([subpath, targets]) => (targets.length > 0 ? [subpath] : [])),
      ),
      files: new Set(entries.flatMap(([, targets]) => targets)),
    };
    publishedCache.set(pkg, published);
    return published;
  };
};

// Every file an import may load: a package export lists one per condition, such as types and default.
export const importTargets = (
  root: string,
  packages: ReadonlyArray<string>,
): ((from: string, specifier: string) => ReadonlyArray<string>) => {
  const real = realpathSync(root);
  const published = packages.map(publishedIn(real));
  return (from, specifier) => {
    if (specifier.startsWith(".")) {
      try {
        return [
          relative(real, realpathSync(Bun.resolveSync(specifier, join(real, dirname(from))))),
        ];
      } catch {
        return [];
      }
    }
    const pkg = published.find(
      ({ name }) => name !== undefined && (specifier === name || specifier.startsWith(`${name}/`)),
    );
    return pkg?.entries.get(`.${specifier.slice(pkg.name?.length)}`) ?? [];
  };
};

export const importResolver = (
  root: string,
  packages: ReadonlyArray<string>,
): ((from: string, specifier: string) => string | undefined) => {
  const targets = importTargets(root, packages);
  return (from, specifier) => targets(from, specifier)[0];
};
