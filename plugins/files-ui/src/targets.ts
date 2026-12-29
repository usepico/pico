// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import * as fs from "node:fs";
import { readlink, realpath, stat } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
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

const around = async (wanted: Map<string, "all" | Set<string>>, path: string) => {
  const folder = await nearestFolder(path);
  add(wanted, folder, relative(folder, path).split("/")[0] ?? "");
  if (folder !== "/") add(wanted, dirname(folder), basename(folder));
};

export const targetsFor = async (path: string, listing: boolean): Promise<Interest> => {
  const wanted = new Map<string, "all" | Set<string>>();
  await around(wanted, path);
  const real = await realpath(path).catch(() => undefined);
  if (real !== undefined && real !== path) add(wanted, dirname(real), basename(real));
  if (real === undefined) {
    const link = await readlink(path).catch(() => undefined);
    if (link !== undefined) await around(wanted, resolve(dirname(path), link));
  }
  if (listing && (await isDirectory(path))) add(wanted, path, "all");
  return wanted;
};

const identityOf = (dir: string) =>
  stat(dir).then(
    ({ dev, ino }) => `${dev}:${ino}`,
    () => undefined,
  );

class Watches {
  readonly #open = new Map<
    string,
    {
      readonly watcher: fs.FSWatcher;
      readonly identity: string | undefined;
      interest: "all" | ReadonlySet<string>;
    }
  >();

  readonly #onEvent: (dir: string, name: string | null) => void;

  constructor(onEvent: (dir: string, name: string | null) => void) {
    this.#onEvent = onEvent;
  }

  async sync(wanted: Interest) {
    let every = true;
    for (const [dir, held] of this.#open)
      if (!wanted.has(dir)) {
        held.watcher.close();
        this.#open.delete(dir);
      }
    for (const [dir, interest] of wanted) {
      const identity = await identityOf(dir);
      const held = this.#open.get(dir);
      if (held !== undefined && held.identity === identity) {
        held.interest = interest;
        continue;
      }
      held?.watcher.close();
      this.#open.delete(dir);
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
        this.#open.set(dir, { watcher, identity, interest });
      } catch {
        every = false;
      }
    }
    return every;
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
