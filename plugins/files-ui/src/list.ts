// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import { type Stats } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@usepico/kernel-api";
import { reasonOf } from "./disk.ts";
import { loop, pulse } from "./following/follow.ts";
import { system } from "./following/system.ts";
import { relativeReason, resolvePath } from "./paths.ts";
import { type Entry, type Listing, listLimit } from "./schemas.ts";
import { targetsFor, watches } from "./following/targets.ts";

const rescanFrom = 256;
const statChunk = 128;

const entryOf = (name: string, stats: Stats): Entry =>
  stats.isDirectory()
    ? { name, kind: "directory", size: 0, mtime: stats.mtimeMs }
    : { name, kind: "file", size: stats.size, mtime: stats.mtimeMs };

const statEntry = async (folder: string, name: string): Promise<Entry | undefined> => {
  const path = join(folder, name);
  try {
    const own = await lstat(path);
    if (!own.isSymbolicLink()) return entryOf(name, own);
    return entryOf(name, await stat(path).catch(() => own));
  } catch {
    return undefined;
  }
};

const readFolder = async (folder: string) => {
  const names = await system.readdir(folder);
  const entries = new Map<string, Entry>();
  let truncated = false;
  for (let at = 0; at < names.length && !truncated; at += statChunk)
    for (const entry of await Promise.all(
      names.slice(at, at + statChunk).map((name) => statEntry(folder, name)),
    ))
      if (entry === undefined) continue;
      else if (entries.size < listLimit) entries.set(entry.name, entry);
      else truncated = true;
  return { entries, truncated };
};

const folderStats = (path: string) =>
  stat(path).then(
    (stats) => (stats.isDirectory() ? stats : undefined),
    () => undefined,
  );

const same = (a: Entry | undefined, b: Entry) =>
  a !== undefined && a.kind === b.kind && a.size === b.size && a.mtime === b.mtime;

class Folder {
  #names = new Set<string>();
  #rescan = false;
  #entries = new Map<string, Entry>();
  #truncated = false;
  #present: boolean | undefined;

  readonly path: string;
  readonly #given: string;
  readonly #publish: (listing: Listing) => void;
  readonly #poke: () => void;

  constructor(path: string, given: string, publish: (listing: Listing) => void, poke: () => void) {
    this.path = path;
    this.#given = given;
    this.#publish = publish;
    this.#poke = poke;
  }

  heard(dir: string, name: string | null) {
    if (dir !== this.path || name === null) this.#rescan = true;
    else this.#names.add(name);
    this.#poke();
  }

  #emit() {
    this.#publish({ entries: [...this.#entries.values()], truncated: this.#truncated });
  }

  async evaluate(polled: boolean, strict: boolean) {
    const batch = this.#names;
    const full = this.#rescan;
    this.#names = new Set();
    this.#rescan = false;
    const stats = await folderStats(this.path);
    if (stats === undefined) {
      if (strict) throw ActionFailed.failed(`cannot list ${this.#given}: not a folder`);
      const was = this.#present;
      this.#present = false;
      this.#entries = new Map();
      this.#truncated = false;
      if (was !== false) this.#emit();
      return;
    }
    let changed = this.#present !== true;
    const names = [...batch];
    const rescan = full || polled || this.#present !== true || names.length >= rescanFrom;
    const seen = rescan ? [] : await this.#statAll(names);
    const patchable =
      !rescan &&
      !seen.some((entry, at) => {
        const held = this.#entries.has(names[at] ?? "");
        return entry === undefined
          ? held && this.#truncated
          : !held && (this.#truncated || this.#entries.size >= listLimit);
      });
    if (patchable)
      seen.forEach((entry, at) => {
        const name = names[at] ?? "";
        const held = this.#entries.get(name);
        if (entry === undefined) {
          if (held === undefined) return;
          this.#entries.delete(name);
        } else if (same(held, entry)) return;
        else this.#entries.set(name, entry);
        changed = true;
      });
    else {
      const read = await readFolder(this.path).catch((error: unknown) => {
        if (strict) throw ActionFailed.failed(`cannot list ${this.#given}: ${reasonOf(error)}`);
        return undefined;
      });
      if (read === undefined) return;
      changed ||= read.truncated !== this.#truncated || read.entries.size !== this.#entries.size;
      for (const [name, entry] of read.entries) changed ||= !same(this.#entries.get(name), entry);
      this.#entries = read.entries;
      this.#truncated = read.truncated;
    }
    this.#present = true;
    if (changed) this.#emit();
  }

  #statAll(names: ReadonlyArray<string>) {
    return Promise.all(names.map((name) => statEntry(this.path, name)));
  }
}

export const listFolder = (home: string, given: string) =>
  Stream.callback<Listing, ActionFailed>((out) =>
    Effect.gen(function* () {
      const path = resolvePath(home, given);
      if (path === undefined)
        return yield* ActionFailed.failed(`cannot list ${given}: ${relativeReason}`);
      const poked = yield* pulse;
      const poke = () => Queue.offerUnsafe(poked, undefined);
      const folder = new Folder(path, given, (listing) => Queue.offerUnsafe(out, listing), poke);
      const folders = yield* watches((dir, name) => folder.heard(dir, name));
      const evaluate = (polled: boolean, strict = false) =>
        Effect.tryPromise({
          try: async () => {
            const watched = await folders.sync(await targetsFor(path, true));
            await folder.evaluate(polled, strict);
            return watched;
          },
          catch: (error) =>
            error instanceof ActionFailed ? error : ActionFailed.failed(String(error)),
        });
      const watched = yield* evaluate(false, true);
      return yield* loop(poked, (polled) => Effect.orDie(evaluate(polled)), watched);
    }),
  );
