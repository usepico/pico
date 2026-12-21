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
}

export interface SessionGroup {
  readonly key: string;
  readonly name: string;
  readonly sessions: ReadonlyArray<SessionNode>;
}

export const treeOf = ({ workspaces, children, sessions }: SessionLists) => {
  const cwds = new Map(sessions.map(({ id, cwd }) => [id, cwd]));
  const isChild = new Set(children.map(({ child }) => child));
  return workspaces.map(({ workspace, sessions: ids }): SessionGroup => ({
    key: workspace.id,
    name: workspace.name,
    sessions: ids.flatMap((id) => {
      const cwd = cwds.get(id);
      return cwd === undefined || isChild.has(id) ? [] : [{ id, cwd }];
    }),
  }));
};
