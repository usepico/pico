import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { Workspace } from "@usepico/workspaces/api";

export const SessionLists = Schema.Struct({
  workspaces: Schema.Array(
    Schema.Struct({ workspace: Workspace, sessions: Schema.Array(SessionId) }),
  ),
  children: Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
  sessions: Schema.Array(Schema.Struct({ id: SessionId, cwd: Schema.String })),
});
export type SessionLists = typeof SessionLists.Type;

export interface SessionNode {
  readonly id: SessionId;
  readonly cwd: string;
  readonly children: ReadonlyArray<SessionNode>;
}

export interface SessionGroup {
  readonly key: string;
  readonly name: string;
  readonly sessions: ReadonlyArray<SessionNode>;
}

export const otherSessions = "Other sessions";

// A group per workspace that is not archived, in the order the lists give, then the sessions of no
// workspace. A session whose parent shows in the tree shows only under that parent, also when its
// own workspace is archived.
export const treeOf = ({ workspaces, children, sessions }: SessionLists) => {
  const cwds = new Map(sessions.map(({ id, cwd }) => [id, cwd]));
  const open = workspaces.filter(({ workspace }) => !workspace.archived);
  const inWorkspace = new Set(workspaces.flatMap((each) => each.sessions));
  const other = sessions.map(({ id }) => id).filter((id) => !inWorkspace.has(id));
  const shown = new Set(
    [...open.flatMap((each) => each.sessions), ...other].filter((id) => cwds.has(id)),
  );
  const parents = new Map(
    children.filter(({ child }) => cwds.has(child)).map(({ parent, child }) => [child, parent]),
  );
  const shows = (id: SessionId): boolean => {
    const parent = parents.get(id);
    return shown.has(id) || (parent !== undefined && shows(parent));
  };
  const kids = new Map<SessionId, Array<SessionId>>();
  for (const [child, parent] of parents)
    if (shows(parent)) kids.set(parent, [...(kids.get(parent) ?? []), child]);
  const nested = new Set([...kids.values()].flat());
  const node = (id: SessionId): SessionNode => ({
    id,
    cwd: cwds.get(id) ?? "",
    children: (kids.get(id) ?? []).map(node),
  });
  const roots = (ids: ReadonlyArray<SessionId>) =>
    ids.filter((id) => shown.has(id) && !nested.has(id)).map(node);
  const groups: Array<SessionGroup> = open.map(({ workspace, sessions: ids }) => ({
    key: workspace.id,
    name: workspace.name,
    sessions: roots(ids),
  }));
  const others = roots(other);
  return others.length === 0
    ? groups
    : [...groups, { key: "other", name: otherSessions, sessions: others }];
};
