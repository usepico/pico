// oxlint-disable import/no-nodejs-modules -- a folder is read with node:fs, which reports what effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import { readlink, realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import * as Effect from "effect/Effect";
import { fold } from "../paths.ts";
import { acquire, type Listener, release, reopen } from "./watchers.ts";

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

const hopLimit = 8;

export const targetsFor = async (path: string, listing: boolean): Promise<Interest> => {
  const wanted = new Map<string, "all" | Set<string>>();
  await around(wanted, path);
  let hop = path;
  for (let count = 0; count < hopLimit; count++) {
    const link = await readlink(hop).catch(() => undefined);
    if (link === undefined) break;
    hop = resolve(dirname(hop), link);
    await around(wanted, hop);
  }
  const real = await realpath(path).catch(() => undefined);
  if (real !== undefined && real !== path && real !== hop) await around(wanted, real);
  if (listing && (await isDirectory(path))) add(wanted, path, "all");
  return wanted;
};

class Watches {
  readonly #open = new Map<
    string,
    { readonly listener: Listener; generation: number; interest: "all" | ReadonlySet<string> }
  >();

  readonly #replaced = new Set<string>();
  #closed = false;
  readonly #onEvent: (dir: string, name: string | null) => void;

  constructor(onEvent: (dir: string, name: string | null) => void) {
    this.#onEvent = onEvent;
  }

  #named(dir: string, name: string) {
    const child = join(dir, name);
    const replaced = [...this.#open.keys()].some(
      (held) =>
        (dirname(held) === dir && fold(basename(held)) === fold(name)) ||
        held.startsWith(`${child}/`),
    );
    if (replaced) for (const held of this.#open.keys()) this.#replaced.add(held);
  }

  #listener(dir: string): Listener {
    const listener: Listener = {
      event: (name) => {
        const now = this.#open.get(dir)?.interest;
        if (now === undefined) return;
        if (name === null) return this.#onEvent(dir, null);
        this.#named(dir, name);
        if (now === "all" || now.has(fold(name))) this.#onEvent(dir, name);
      },
      lost: () => {
        if (this.#open.get(dir)?.listener === listener) this.#open.delete(dir);
        this.#onEvent(dir, null);
      },
    };
    return listener;
  }

  async sync(wanted: Interest) {
    let every = true;
    for (const [dir, held] of this.#open)
      if (!wanted.has(dir)) {
        release(dir, held.listener);
        this.#open.delete(dir);
      }
    const due = [...this.#replaced].flatMap((dir) => {
      const held = this.#open.get(dir);
      return held === undefined ? [] : [[dir, held.generation] as const];
    });
    this.#replaced.clear();
    for (const [dir, generation] of reopen(due)) {
      const held = this.#open.get(dir);
      if (generation !== undefined && held !== undefined) held.generation = generation;
      else this.#open.delete(dir);
    }
    for (const [dir, interest] of wanted) {
      if (this.#closed) return every;
      const held = this.#open.get(dir);
      if (held !== undefined) {
        held.interest = interest;
        continue;
      }
      try {
        const listener = this.#listener(dir);
        this.#open.set(dir, { listener, interest, generation: acquire(dir, listener) });
      } catch {
        every = false;
      }
    }
    return every;
  }

  close() {
    this.#closed = true;
    for (const [dir, { listener }] of this.#open) release(dir, listener);
    this.#open.clear();
  }
}

export const watches = (onEvent: (dir: string, name: string | null) => void) =>
  Effect.acquireRelease(
    Effect.sync(() => new Watches(onEvent)),
    (made) => Effect.sync(() => made.close()),
  );
