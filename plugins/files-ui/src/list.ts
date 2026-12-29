// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import { type Stats } from "node:fs";
import { lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ActionFailed } from "@usepico/kernel-api";
import { reasonOf } from "./disk.ts";
import { loop, pulse } from "./follow.ts";
import { relativeReason, resolvePath } from "./paths.ts";
import { type Entry, type Listing, listLimit } from "./schemas.ts";
import { targetsFor, watches } from "./targets.ts";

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
  const names = await readdir(folder);
  const taken = names.slice(0, listLimit);
  const entries = new Map<string, Entry>();
  for (let at = 0; at < taken.length; at += statChunk)
    for (const entry of await Promise.all(
      taken.slice(at, at + statChunk).map((name) => statEntry(folder, name)),
    ))
      if (entry !== undefined) entries.set(entry.name, entry);
  return { entries, truncated: names.length > listLimit };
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
  #ino: number | undefined;
  #mtime: number | undefined;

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

  async evaluate(idle: boolean, strict: boolean) {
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
      this.#ino = undefined;
      if (was !== false) this.#emit();
      return;
    }
    let changed = this.#present !== true;
    if (
      full ||
      batch.size >= rescanFrom ||
      stats.ino !== this.#ino ||
      (idle && stats.mtimeMs !== this.#mtime)
    ) {
      const read = await readFolder(this.path).catch((error: unknown) => {
        if (strict) throw ActionFailed.failed(`cannot list ${this.#given}: ${reasonOf(error)}`);
        return undefined;
      });
      if (read === undefined) return;
      changed ||= read.truncated !== this.#truncated || read.entries.size !== this.#entries.size;
      for (const [name, entry] of read.entries) changed ||= !same(this.#entries.get(name), entry);
      this.#entries = read.entries;
      this.#truncated = read.truncated;
    } else
      for (const name of batch) {
        const entry = await statEntry(this.path, name);
        const held = this.#entries.get(name);
        if (entry === undefined) {
          if (held === undefined) continue;
          this.#entries.delete(name);
        } else if (!same(held, entry)) this.#entries.set(name, entry);
        else continue;
        changed = true;
        if (this.#truncated && (held === undefined || entry === undefined)) this.#rescan = true;
      }
    this.#present = true;
    this.#ino = stats.ino;
    this.#mtime = stats.mtimeMs;
    if (changed) this.#emit();
    if (this.#rescan) this.#poke();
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
      const evaluate = (idle: boolean, strict = false) =>
        Effect.tryPromise({
          try: async () => {
            folders.sync(await targetsFor(path, true));
            await folder.evaluate(idle, strict);
          },
          catch: (error) =>
            error instanceof ActionFailed ? error : ActionFailed.failed(String(error)),
        });
      yield* evaluate(false, true);
      return yield* loop(poked, (idle) => Effect.orDie(evaluate(idle)));
    }),
  );
