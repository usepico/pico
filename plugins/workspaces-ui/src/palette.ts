import type { SessionId } from "@usepico/transcript/api";
import type { SessionGroup, SessionLists } from "./tree.ts";
import { untitled } from "./tree.ts";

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
  readonly draft: boolean;
}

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
      ...drafts.map(({ id, name: label }) => ({
        id,
        label,
        detail: name,
        draft: true,
        rank: rankOf(id, true),
      })),
      ...sessions.map(({ id, title }) => ({
        id,
        label: title,
        detail: name,
        draft: false,
        rank: rankOf(id, false),
      })),
    ])
    .toSorted((a, b) => (a.rank === b.rank ? (a.id < b.id ? 1 : -1) : b.rank - a.rank))
    .map(({ id, label, detail, draft }) => ({ id, label, detail, draft }));
};

export interface ClosedWorkspace {
  readonly name: string;
  readonly sessions: ReadonlyArray<SessionId>;
}

const noWorkspace = "No workspace";

// What an archived row shows beside its title: the workspace and the mark. The row's own detail is "" for a
// session in no workspace, so that the search matches no archived session on the words No workspace.
export const archivedDetail = (detail: string) =>
  `${detail === "" ? noWorkspace : detail} · Archived`;

// The archived root sessions, in the groups of the workspace they opened in, as the lists name them, and in a
// group named "" when they opened in none. `closed` is null when the list of archived workspaces failed, and then
// a session whose workspace may be one of them is left out.
export const archivedGroups = (
  archived: ReadonlySet<SessionId>,
  lists: SessionLists,
  closed: ReadonlyArray<ClosedWorkspace> | null,
): ReadonlyArray<SessionGroup> => {
  const titleOf = new Map(lists.titles.map(({ session, title }) => [session, title]));
  const isChild = new Set(lists.children.map(({ child }) => child));
  const placed = new Set<SessionId>();
  const groupOf = (name: string, ids: ReadonlyArray<SessionId>): SessionGroup => ({
    key: name,
    name,
    drafts: [],
    sessions: ids.flatMap((id) => {
      const title = titleOf.get(id);
      if (!archived.has(id) || isChild.has(id) || title === undefined) return [];
      placed.add(id);
      return [{ id, title: title ?? untitled }];
    }),
  });
  const named = [
    ...lists.workspaces.map(({ workspace, sessions }) => groupOf(workspace.name, sessions)),
    ...(closed ?? []).map(({ name, sessions }) => groupOf(name, sessions)),
  ];
  const elsewhere = closed === null ? [] : [...archived].filter((id) => !placed.has(id));
  return [...named, groupOf("", elsewhere)];
};
