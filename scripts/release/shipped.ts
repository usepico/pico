import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import * as Schema from "effect/Schema";

const Dependencies = Schema.optional(Schema.Record(Schema.String, Schema.String));
const Manifest = Schema.Struct({
  name: Schema.String,
  dependencies: Dependencies,
  optionalDependencies: Dependencies,
  peerDependencies: Dependencies,
});
const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

const manifestOf = (dir: string) => decodeManifest(readFileSync(join(dir, "package.json"), "utf8"));

export interface Shipped {
  // From the checkout's root, and the same in the release.
  readonly dir: string;
  readonly manifest: typeof Manifest.Type;
  readonly own: boolean;
}

export interface Closure {
  readonly packages: ReadonlyArray<Shipped>;
  // Each link in a node_modules by its path, with the directory it leads to, both from the root.
  readonly links: ReadonlyMap<string, string>;
}

// The runtime, the page of the desktop and of the phone, and every plugin, with each package their package.json files depend
// on, found from the package that names it the way Bun finds it. An optional package that is not
// installed, such as another platform's addon, is left out.
export const shippedFrom = (root: string): Closure => {
  const from = (path: string) => relative(root, path).replaceAll(sep, "/");
  const installed = (dir: string, name: string) => {
    for (let at = dir; ; at = dirname(at)) {
      const path = join(at, "node_modules", name);
      if (existsSync(join(path, "package.json"))) return path;
      if (at === root) return undefined;
    }
  };
  const packages = new Map<string, Shipped>();
  const links = new Map<string, string>();
  const queue = [
    join(root, "packages", "runtime"),
    join(root, "plugins", "ui", "desktop"),
    join(root, "plugins", "ui", "mobile"),
    ...readdirSync(join(root, "plugins"))
      .toSorted()
      .map((name) => join(root, "plugins", name))
      .filter((dir) => existsSync(join(dir, "package.json"))),
  ];
  for (const dir of queue) {
    if (packages.has(dir)) continue;
    const manifest = manifestOf(dir);
    const own = !dir.split(sep).includes("node_modules");
    packages.set(dir, { dir: from(dir), manifest, own });
    const optional = { ...manifest.optionalDependencies, ...manifest.peerDependencies };
    for (const name of Object.keys({ ...manifest.dependencies, ...optional })) {
      const path = installed(dir, name);
      if (path === undefined) {
        if (name in optional) continue;
        throw new Error(`${from(dir)} depends on ${name}, which is not installed; run bun install`);
      }
      const real = realpathSync(path);
      if (!real.startsWith(`${root}${sep}`))
        throw new Error(
          `${from(dir)} depends on ${name}, which is linked to ${real}, outside the checkout; run bun install`,
        );
      if (real !== path) links.set(from(path), from(real));
      queue.push(real);
    }
  }
  return { packages: [...packages.values()], links };
};
