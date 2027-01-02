import { type HostList, hostOfHome, shown, withHome, withHostId } from "./host-list.ts";
import type { HostId } from "@usepico/devices/api";
import { type Saved, writeHosts } from "./host-store.ts";
import { homeOfHost, keyOfHome, type Opening, type ShownHost } from "./opening.ts";

// The list of hosts in use, and where it is saved. Every change to it goes through here, and a change is saved
// once the save before it has ended, the latest list last. A damaged file is never written.
export const openHosts = (
  opening: Opening,
  file: string,
  defaultHome: string,
  shows: (host: ShownHost) => void,
  // What pico/devices calls the host of a home.
  nameOf: (home: string) => Promise<string>,
) => {
  let list = opening._tag === "Listed" ? opening.list : undefined;
  let failure: string | undefined;
  let writing: Promise<void> | undefined;
  const listeners: Array<() => void> = [];
  const changed = () => listeners.forEach((listener) => listener());
  let stale = opening._tag === "Listed" && opening.changed;

  const write = async () => {
    while (stale && list !== undefined) {
      stale = false;
      const result: Saved = await writeHosts(file, list);
      failure = result._tag === "Failed" ? result.reason : undefined;
      changed();
    }
    writing = undefined;
  };
  const save = () => {
    stale = true;
    writing ??= write();
    return writing;
  };
  if (stale) void save();

  const switchTo = (key: string) => {
    const host = list?.hosts.find((each) => each.key === key);
    if (list === undefined || host === undefined) return;
    const next = shown(list, key);
    if (next !== list) {
      list = next;
      void save();
      changed();
    }
    shows({ key, home: homeOfHost(host, defaultHome) });
  };

  // Adds a home of this computer to the list, unless it is there, and shows it. While the list is damaged the
  // home is shown and nothing is written.
  const joinHome = async (dir: string) => {
    const home = { _tag: "Home", dir, isDefault: dir === defaultHome } as const;
    const key = keyOfHome(home);
    if (list === undefined) return shows({ key, home });
    if (hostOfHome(list, dir) === undefined) {
      const name = await nameOf(dir);
      // The list may have changed while the name was asked for.
      if (list !== undefined) list = withHome(list, { key, home: dir, name });
    }
    if (list !== undefined) list = shown(list, key);
    void save();
    changed();
    shows({ key, home });
  };

  // Saves the id that a host's pico gave, also when it is not the one saved: the home was deleted and installed again.
  const identify = (key: string, hostId: typeof HostId.Type) => {
    const host = list?.hosts.find((each) => each.key === key);
    if (list === undefined || host === undefined || host.hostId === hostId) return;
    list = withHostId(list, key, hostId);
    void save();
    changed();
  };

  return {
    joinHome,
    identify,
    // Calls the listener after each change of the list and after each save that ends.
    subscribe: (listener: () => void) => void listeners.push(listener),
    // The host at a position of the list, counted from 1.
    switchToPosition: (position: number) => {
      const host = list?.hosts[position - 1];
      if (host !== undefined) switchTo(host.key);
    },
    switchTo,
    // What the person can read of the list and of saving it.
    state: () => ({
      list,
      failure,
      damaged: opening._tag === "Damaged" ? opening.reason : undefined,
    }),
    // Resolves when every change so far is written.
    saved: () => writing ?? Promise.resolve(),
  };
};
