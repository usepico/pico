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
// workspace. A session whose parent exists shows only under that parent.
export const treeOf = ({ workspaces, children, sessions }: SessionLists) => {
  const cwds = new Map(sessions.map(({ id, cwd }) => [id, cwd]));
  const kids = new Map<SessionId, Array<SessionId>>();
  for (const { parent, child } of children)
    if (cwds.has(parent) && cwds.has(child)) kids.set(parent, [...(kids.get(parent) ?? []), child]);
  const nested = new Set([...kids.values()].flat());
  const node = (id: SessionId): SessionNode => ({
    id,
    cwd: cwds.get(id) ?? "",
    children: (kids.get(id) ?? []).map(node),
  });
  const roots = (ids: ReadonlyArray<SessionId>) =>
    ids.filter((id) => cwds.has(id) && !nested.has(id)).map(node);
  const inWorkspace = new Set(workspaces.flatMap((each) => each.sessions));
  const groups: Array<SessionGroup> = workspaces
    .filter(({ workspace }) => !workspace.archived)
    .map(({ workspace, sessions: ids }) => ({
      key: workspace.id,
      name: workspace.name,
      sessions: roots(ids),
    }));
  const other = roots(sessions.map(({ id }) => id).filter((id) => !inWorkspace.has(id)));
  return other.length === 0
    ? groups
    : [...groups, { key: "other", name: otherSessions, sessions: other }];
};
