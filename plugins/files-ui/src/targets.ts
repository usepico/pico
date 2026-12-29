// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, relative } from "node:path";
import * as Effect from "effect/Effect";
import { fold } from "./paths.ts";

export type Interest = ReadonlyMap<string, "all" | ReadonlySet<string>>;

const isDirectory = (path: string) =>
  stat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  );

const add = (wanted: Map<string, "all" | Set<string>>, dir: string, name: string) => {
  const held = wanted.get(dir);
  if (name === "all" || held === "all") wanted.set(dir, "all");
  else if (held === undefined) wanted.set(dir, new Set([fold(name)]));
  else held.add(fold(name));
};

const nearestFolder = async (path: string) => {
  let folder = dirname(path);
  while (folder !== "/" && !(await isDirectory(folder))) folder = dirname(folder);
  return folder;
};

// The folders whose events can change what path is: the nearest folder that exists above it, that one's own
// parent for the case that it is replaced, and, for a symbolic link, the folder of its target. A listing
// also watches the folder itself.
export const targetsFor = async (path: string, listing: boolean): Promise<Interest> => {
  const wanted = new Map<string, "all" | Set<string>>();
  const folder = await nearestFolder(path);
  add(wanted, folder, relative(folder, path).split("/")[0] ?? "");
  if (folder !== "/") add(wanted, dirname(folder), basename(folder));
  const real = await realpath(path).catch(() => undefined);
  if (real !== undefined && real !== path) add(wanted, dirname(real), basename(real));
  if (listing && (await isDirectory(path))) add(wanted, path, "all");
  return wanted;
};

class Watches {
  readonly #open = new Map<
    string,
    { readonly watcher: fs.FSWatcher; interest: "all" | ReadonlySet<string> }
  >();

  readonly #onEvent: (dir: string, name: string | null) => void;

  constructor(onEvent: (dir: string, name: string | null) => void) {
    this.#onEvent = onEvent;
  }

  sync(wanted: Interest) {
    for (const [dir, held] of this.#open)
      if (!wanted.has(dir)) {
        held.watcher.close();
        this.#open.delete(dir);
      }
    for (const [dir, interest] of wanted) {
      const held = this.#open.get(dir);
      if (held !== undefined) {
        held.interest = interest;
        continue;
      }
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
          const now = this.#open.get(dir)?.interest;
          if (now === undefined) return;
          if (name === null || name === undefined) return this.#onEvent(dir, null);
          if (now === "all" || now.has(fold(String(name)))) this.#onEvent(dir, String(name));
        });
        watcher.on("error", () => {
          watcher.close();
          if (this.#open.get(dir)?.watcher === watcher) this.#open.delete(dir);
          this.#onEvent(dir, null);
        });
        this.#open.set(dir, { watcher, interest });
      } catch {
        continue;
      }
    }
  }

  close() {
    for (const { watcher } of this.#open.values()) watcher.close();
    this.#open.clear();
  }
}

export const watches = (onEvent: (dir: string, name: string | null) => void) =>
  Effect.acquireRelease(
    Effect.sync(() => new Watches(onEvent)),
    (made) => Effect.sync(() => made.close()),
  );
