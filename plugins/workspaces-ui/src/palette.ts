import type { SessionId } from "@usepico/transcript/api";
import type { SessionGroup } from "./tree.ts";

export interface Use {
  readonly session: SessionId;
  readonly running: boolean;
  readonly end: number | null;
}

export const recentCount = 5;
export const searchedCount = 20;

export interface SessionRow {
  readonly id: SessionId;
  readonly label: string;
  readonly detail: string;
}

// The sessions of the groups the sidebar shows, drafts included, the last used first: one that runs or is
// being sent, then by the seq of its newest run-end, and a session that never ran or without pico/loop by
// when it was made, the newest first. ids are ULIDs, so they sort by time.
export const sessionRows = (
  groups: ReadonlyArray<SessionGroup>,
  uses: ReadonlyArray<Use>,
): ReadonlyArray<SessionRow> => {
  const used = new Map(uses.map((use) => [use.session, use]));
  const rankOf = (id: SessionId, draft: boolean) => {
    const use = used.get(id);
    return draft || use?.running === true ? Infinity : (use?.end ?? -1);
  };
  return groups
    .flatMap(({ name, drafts, sessions }) => [
      ...drafts.map(({ id, name: label }) => ({ id, label, detail: name, rank: rankOf(id, true) })),
      ...sessions.map(({ id, title }) => ({
        id,
        label: title,
        detail: name,
        rank: rankOf(id, false),
      })),
    ])
    .toSorted((a, b) => (a.rank === b.rank ? (a.id < b.id ? 1 : -1) : b.rank - a.rank))
    .map(({ id, label, detail }) => ({ id, label, detail }));
};
