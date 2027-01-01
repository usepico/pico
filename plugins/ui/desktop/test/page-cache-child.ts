// Stands in a test release for packages/page-build/src/child.ts (the real one is child-real.ts beside it).
// @effect-diagnostics nodeBuiltinImport:off -- a plain script of the release, in no Effect program
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  type Stats,
} from "node:fs";
import { join, relative, resolve } from "node:path";

interface Request {
  readonly release: string;
  readonly version: string;
  readonly out: string;
  readonly plugins: ReadonlyArray<{
    readonly package: string;
    readonly from: "pico" | "user";
    readonly dir: string;
    readonly ui: string;
  }>;
}

const sha = (...parts: ReadonlyArray<string | Uint8Array>) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part).update("\0");
  return hash.digest("hex");
};

const stampOf = ({ size, mtimeMs, ctimeMs, ino }: Stats) => `${size} ${mtimeMs} ${ctimeMs} ${ino}`;

// node_modules are left out: they are the same in every release of a version.
const releaseStamps = (root: string) => {
  const stamped: Array<string> = [];
  const visit = (dir: string, shown: string) => {
    for (const name of readdirSync(dir).toSorted()) {
      if (name === "node_modules") continue;
      const stat = lstatSync(join(dir, name));
      stamped.push(`${join(shown, name)} ${stampOf(stat)}`);
      if (stat.isDirectory()) visit(join(dir, name), join(shown, name));
    }
  };
  visit(root, "");
  return stamped;
};

const kindOf = (stat: Stats) =>
  stat.isFile() ? "file" : stat.isDirectory() ? "folder" : stat.isSymbolicLink() ? "link" : "other";

const userTree = (root: string, content: boolean) => {
  const keyed: Array<string> = [];
  const stamped: Array<string> = [];
  const base = realpathSync(root);
  const visit = (dir: string, shown: string, above: ReadonlySet<string>) => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      const rel = join(shown, name);
      const link = lstatSync(path);
      let stat = link;
      if (link.isSymbolicLink()) {
        stamped.push(`${rel} link ${stampOf(link)}`);
        try {
          stat = statSync(path);
          const target = relative(base, realpathSync(path));
          keyed.push(`${rel} link ${target.startsWith("..") ? "outside" : target}`);
        } catch {
          keyed.push(`${rel} dangling`);
          continue;
        }
      }
      stamped.push(`${rel} ${stampOf(stat)}`);
      if (stat.isDirectory()) {
        const real = realpathSync(path);
        keyed.push(`${rel}/`);
        if (above.has(real)) keyed.push(`${rel} cycle`);
        else visit(path, rel, new Set([...above, real]));
      } else if (!stat.isFile()) keyed.push(`${rel} ${kindOf(stat)}`);
      else if (content) keyed.push(`${rel} ${sha(readFileSync(path))}`);
      else keyed.push(rel);
    }
  };
  visit(root, "", new Set([base]));
  return { key: sha(...keyed), stamps: sha(...stamped) };
};

const fingerprint = (request: Request, content: boolean) => {
  const { release, version, plugins } = request;
  const released = releaseStamps(release);
  const trees = new Map<string, ReturnType<typeof userTree>>();
  const plugin = ({ package: pkg, from, dir, ui }: Request["plugins"][number]) => {
    if (from === "pico") return [pkg, from, relative(release, dir), relative(release, ui)];
    if (!trees.has(dir)) trees.set(dir, userTree(dir, content));
    return [pkg, from, relative(dir, ui)];
  };
  const keyed = plugins.map(plugin);
  const roots = [...trees.values()];
  const releaseKey = sha(...released);
  return {
    key: sha(release, version, releaseKey, JSON.stringify(keyed), ...roots.map((each) => each.key)),
    stamps: sha(...released, ...roots.map((each) => each.stamps)),
  };
};

// Renames from a temporary name, so that a start killed midway leaves no half-made entry.
export const publish = (store: string, key: string, out: string) => {
  mkdirSync(store, { recursive: true });
  const temporary = join(store, `.${randomUUID()}`);
  mkdirSync(temporary);
  cpSync(join(out, "page"), join(temporary, "page"), { recursive: true });
  cpSync(join(out, "result.json"), join(temporary, "result.json"));
  try {
    renameSync(temporary, join(store, key));
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true });
    if (!existsSync(join(store, key, "result.json"))) throw error;
  }
};

// A name in a variable, as the checkout has no child-real.ts for the type checker to find.
const real = "./child-real.ts";

const traced = (store: string, out: string, page: "built" | "reused") => {
  mkdirSync(store, { recursive: true });
  appendFileSync(join(store, "starts.log"), `${JSON.stringify({ out, page })}\n`);
};

// Every file the builds read, or undefined when one of them did not say.
const watchBuilds = () => {
  const read = new Set<string>();
  let complete = true;
  const build = Bun.build.bind(Bun);
  Reflect.set(Bun, "build", async (config: Bun.BuildConfig) => {
    const result = await build(config);
    if (result.metafile === undefined) complete = false;
    const virtual = new Set(Object.keys(config.files ?? {}).map((file) => resolve(file)));
    for (const file of Object.keys(result.metafile?.inputs ?? {}))
      if (!virtual.has(resolve(file))) read.add(resolve(file));
    return result;
  });
  return () => (complete && read.size > 0 ? read : undefined);
};

const isBelow = (dir: string, file: string) => !relative(dir, file).startsWith("..");

const run = async (argument: string, store: string | undefined) => {
  const request: Request = JSON.parse(argument);
  const { out } = request;
  if (store === undefined) {
    await import(real);
    return;
  }
  // The real child's umask.
  process.umask(0o077);
  let before: ReturnType<typeof fingerprint>;
  try {
    before = fingerprint(request, true);
  } catch {
    await import(real);
    return traced(store, out, "built");
  }
  const hit = join(store, before.key);
  if (existsSync(join(hit, "result.json"))) {
    cpSync(join(hit, "page"), join(out, "page"), { recursive: true });
    cpSync(join(hit, "result.json"), join(out, "result.json"));
    return traced(store, out, "reused");
  }
  const inputs = watchBuilds();
  await import(real);
  traced(store, out, "built");
  const outcome: { readonly failed?: ReadonlyArray<unknown> } = JSON.parse(
    readFileSync(join(out, "result.json"), "utf8"),
  );
  const read = inputs();
  const homes = [
    request.release,
    ...request.plugins.filter((each) => each.from === "user").map((each) => each.dir),
  ];
  try {
    const roots = homes.map((dir) => realpathSync(dir));
    if (
      outcome.failed?.length === 0 &&
      read !== undefined &&
      [...read].every((file) => roots.some((dir) => isBelow(dir, realpathSync(file)))) &&
      fingerprint(request, false).stamps === before.stamps
    )
      publish(store, before.key, out);
  } catch {
    // A page that could not be stored is built again at the next start.
  }
};

if (import.meta.main) await run(Bun.argv[2] ?? "", process.env["PICO_TEST_PAGE_CACHE"]);
