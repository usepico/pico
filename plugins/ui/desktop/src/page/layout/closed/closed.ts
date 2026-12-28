import type { SerializedDockview } from "dockview";
import * as Option from "effect/Option";
import type { Draft } from "@usepico/ui/client";
import { decodeTab, followed, type Tab } from "@usepico/ui-page/tab";

type SessionId = Draft["session"];

export interface ClosedTab {
  readonly _tag: "Tab";
  readonly id: string;
  readonly tab: Tab;
  readonly title: string;
  readonly space: string;
  readonly panel: string;
  readonly index: number;
}

export interface ClosedSpace {
  readonly _tag: "Space";
  readonly id: string;
  readonly title: string;
  readonly dock: SerializedDockview;
  readonly recent: ReadonlyArray<string>;
  readonly at: number;
}

export type Closed = ClosedTab | ClosedSpace;

export const tabsOfEntry = (entry: Closed): ReadonlyArray<Tab> =>
  entry._tag === "Tab"
    ? [entry.tab]
    : Object.values(entry.dock.panels).flatMap((panel) =>
        Option.match(decodeTab(panel.params), { onNone: () => [], onSome: (tab) => [tab] }),
      );

const followedOr = (tab: Tab, from: SessionId, to: SessionId) => followed(tab, from, to) ?? tab;

const followedDock = (dock: SerializedDockview, from: SessionId, to: SessionId) => ({
  ...dock,
  panels: Object.fromEntries(
    Object.entries(dock.panels).map(([id, panel]) => [
      id,
      Option.match(decodeTab(panel.params), {
        onNone: () => panel,
        onSome: (tab) => ({ ...panel, params: followedOr(tab, from, to) }),
      }),
    ]),
  ),
});

// The tabs and Spaces the user closed in this window, newest first.
export const makeClosed = () => {
  let list: ReadonlyArray<Closed> = [];
  return {
    add: (entry: Closed) => {
      list = [entry, ...list];
    },
    newest: (): Closed | undefined => list[0],
    // An entry is found by its id each time, since follow makes new objects of the entries.
    find: (id: string): Closed | undefined => list.find((each) => each.id === id),
    take: (id: string) => {
      list = list.filter((each) => each.id !== id);
    },
    // The entries that showed the draft at from show it at to.
    follow: (from: SessionId, to: SessionId) => {
      list = list.map((entry) => ({
        ...entry,
        ...(entry._tag === "Tab"
          ? { tab: followedOr(entry.tab, from, to) }
          : { dock: followedDock(entry.dock, from, to) }),
      }));
    },
  };
};

export const labelOf = (entry: Closed | undefined) =>
  entry?._tag === "Space" ? "Reopen closed Space" : "Reopen closed tab";
