import { type HostList, shown } from "./host-list.ts";
import { type Saved, writeHosts } from "./host-store.ts";
import { type Opening, homeOfHost, type ShownHost } from "./opening.ts";

// The list of hosts in use, and where it is saved. Every change to it goes through here, and a change is saved
// once the save before it has ended, the latest list last. A damaged file is never written.
export const openHosts = (
  opening: Opening,
  file: string,
  defaultHome: string,
  shows: (host: ShownHost) => void,
) => {
  let list = opening._tag === "Listed" ? opening.list : undefined;
  let failure: string | undefined;
  let writing: Promise<void> | undefined;
  let stale = opening._tag === "Listed" && opening.changed;

  const write = async () => {
    while (stale && list !== undefined) {
      stale = false;
      const result: Saved = await writeHosts(file, list);
      failure = result._tag === "Failed" ? result.reason : undefined;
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
    }
    shows({ key, home: homeOfHost(host, defaultHome) });
  };

  return {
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
