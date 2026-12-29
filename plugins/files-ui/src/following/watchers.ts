import { system, type Watcher } from "./system.ts";

export interface Listener {
  readonly event: (name: string | null) => void;
  readonly lost: () => void;
}

interface Held {
  watcher: Watcher;
  generation: number;
  readonly listeners: Set<Listener>;
}

// Bun on Linux hands a second fs.watch of a path the watcher the first one holds, which stays on the old folder after a new one takes its place. One watcher per folder for the whole process, opened again as a whole, avoids it.
const held = new Map<string, Held>();

const start = (dir: string, listeners: Set<Listener>) => {
  const watcher = system.watch(dir, { persistent: false }, (_event, name) => {
    for (const listener of listeners)
      listener.event(name === null || name === undefined ? null : String(name));
  });
  watcher.on("error", () => {
    watcher.close();
    if (held.get(dir)?.watcher !== watcher) return;
    held.delete(dir);
    for (const listener of listeners) listener.lost();
  });
  return watcher;
};

export const acquire = (dir: string, listener: Listener) => {
  const current = held.get(dir);
  if (current !== undefined) {
    current.listeners.add(listener);
    return current.generation;
  }
  const listeners = new Set([listener]);
  held.set(dir, { watcher: start(dir, listeners), generation: 0, listeners });
  return 0;
};

export const release = (dir: string, listener: Listener) => {
  const current = held.get(dir);
  if (current === undefined) return;
  current.listeners.delete(listener);
  if (current.listeners.size > 0) return;
  current.watcher.close();
  held.delete(dir);
};

export const reopen = (requests: ReadonlyArray<readonly [string, number]>) => {
  const generations = new Map<string, number | undefined>();
  const stopped: Array<readonly [string, Held]> = [];
  for (const [dir, generation] of requests) {
    const current = held.get(dir);
    if (current === undefined) generations.set(dir, undefined);
    else if (current.generation !== generation) generations.set(dir, current.generation);
    else {
      current.watcher.close();
      stopped.push([dir, current]);
    }
  }
  for (const [dir, current] of stopped)
    try {
      current.watcher = start(dir, current.listeners);
      current.generation += 1;
      generations.set(dir, current.generation);
    } catch {
      held.delete(dir);
      generations.set(dir, undefined);
    }
  return generations;
};
