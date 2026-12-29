import { system, type Watcher } from "./system.ts";

const startupWindow = 50;

export interface Listener {
  readonly event: (name: string | null) => void;
  readonly lost: () => void;
}

interface Held {
  watcher: Watcher;
  stale: boolean;
  readonly listeners: Set<Listener>;
}

// Bun on Linux hands a second fs.watch of a path the watcher the first one holds, which stays on the old folder after a new one takes its place, and so does a link to the folder. One watcher per path for the whole process, and every watcher closed before any is opened again, avoids it.
const held = new Map<string, Held>();

let looking: ReturnType<typeof setTimeout> | undefined;

// macOS drops what happens in the first moments after any watcher in the process opens or closes, in the watchers already open too, so every listener reads again once those moments have passed.
const lookAgain = () => {
  if (looking !== undefined) return;
  // @effect-diagnostics-next-line globalTimers:off -- a registry shared by the daemon, outside any stream
  looking = setTimeout(() => {
    looking = undefined;
    for (const current of held.values())
      for (const listener of current.listeners) listener.event(null);
  }, startupWindow);
};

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
  lookAgain();
  return watcher;
};

export const acquire = (dir: string, listener: Listener) => {
  const current = held.get(dir);
  if (current !== undefined) {
    current.listeners.add(listener);
    return;
  }
  const listeners = new Set([listener]);
  held.set(dir, { watcher: start(dir, listeners), stale: false, listeners });
};

export const release = (dir: string, listener: Listener) => {
  const current = held.get(dir);
  if (current === undefined) return;
  current.listeners.delete(listener);
  if (current.listeners.size > 0) return;
  current.watcher.close();
  held.delete(dir);
  lookAgain();
};

export const markStale = () => {
  for (const current of held.values()) current.stale = true;
};

export const reopenStale = () => {
  const stale = [...held].filter(([, current]) => current.stale);
  for (const [, current] of stale) {
    current.stale = false;
    current.watcher.close();
  }
  for (const [dir, current] of stale) {
    try {
      current.watcher = start(dir, current.listeners);
    } catch {
      held.delete(dir);
      for (const listener of current.listeners) listener.lost();
      continue;
    }
  }
};
