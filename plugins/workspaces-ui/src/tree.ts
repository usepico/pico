import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, isBlank, isSending } from "@usepico/ui/client";
import { Workspace, WorkspaceId } from "@usepico/workspaces/api";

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

// A new session that pico's lists do not have yet.
export const DraftNode = Schema.Struct({
  id: SessionId,
  workspace: WorkspaceId,
  name: Schema.String,
  sending: Schema.Boolean,
});
export type DraftNode = typeof DraftNode.Type;

export interface SessionGroup {
  readonly key: string;
  readonly name: string;
  readonly drafts: ReadonlyArray<DraftNode>;
  readonly sessions: ReadonlyArray<SessionNode>;
}

const nameOf = ({ text, images, messages }: Draft) => {
  const parts = [...messages, { text, images }];
  const written = parts.map((part) => part.text.trim()).find((each) => each !== "");
  const count = parts.flatMap((part) => part.images).length;
  return written?.split("\n")[0]?.trimEnd() ?? `${count} ${count === 1 ? "image" : "images"}`;
};

const isListed = ({ workspaces, sessions }: SessionLists, { id, workspace }: DraftNode) =>
  sessions.some((session) => session.id === id) &&
  (workspaces.some((each) => each.sessions.includes(id)) ||
    !workspaces.some((each) => each.workspace.id === workspace));

// The drafts to show as rows, newest first. One that moves to a workspace pico has just made stays where it
// was until the next list of workspaces. One on its way loses its start and then its message before the
// lists have its session, so a row shown before stays until they do, or until its session is gone.
export const draftNodes = (
  before: ReadonlyArray<DraftNode>,
  {
    drafts,
    lists,
    listed,
    gone,
  }: {
    readonly drafts: ReadonlyArray<Draft>;
    readonly lists: SessionLists | null;
    // Whether the workspaces of lists came since before was made.
    readonly listed: boolean;
    readonly gone: ReadonlySet<SessionId>;
  },
): ReadonlyArray<DraftNode> => {
  const isOpen = (id: WorkspaceId) =>
    lists?.workspaces.some(({ workspace }) => workspace.id === id);
  const shownIn = (session: SessionId, workspace: WorkspaceId) => {
    const last = before.find(({ id }) => id === session)?.workspace;
    return !listed && last !== undefined && isOpen(last) && !isOpen(workspace) ? last : workspace;
  };
  const starting = drafts.flatMap((draft): ReadonlyArray<DraftNode> =>
    draft.start === null || isBlank(draft)
      ? []
      : [
          {
            id: draft.session,
            workspace: shownIn(draft.session, draft.start.workspace),
            name: nameOf(draft),
            sending: isSending(draft),
          },
        ],
  );
  const started = before.filter((node) => {
    const draft = drafts.find(({ session }) => session === node.id);
    return (
      (draft === undefined ? node.sending : draft.start === null) &&
      !gone.has(node.id) &&
      (lists === null || !isListed(lists, node))
    );
  });
  return [...starting, ...started.map((node) => ({ ...node, sending: true }))].toSorted((a, b) =>
    a.id < b.id ? 1 : -1,
  );
};

export const treeOf = (lists: SessionLists, drafts: ReadonlyArray<DraftNode>) => {
  const { workspaces, children, sessions } = lists;
  const cwds = new Map(sessions.map(({ id, cwd }) => [id, cwd]));
  const isChild = new Set(children.map(({ child }) => child));
  const unlisted = drafts.filter((node) => !isListed(lists, node));
  const groups = workspaces.map(({ workspace, sessions: ids }): SessionGroup => ({
    key: workspace.id,
    name: workspace.name,
    drafts: unlisted.filter((node) => node.workspace === workspace.id),
    sessions: ids.flatMap((id) => {
      const cwd = cwds.get(id);
      return cwd === undefined || isChild.has(id) ? [] : [{ id, cwd }];
    }),
  }));
  const homeless = unlisted.filter(
    (node) => !workspaces.some(({ workspace }) => workspace.id === node.workspace),
  );
  return homeless.length === 0
    ? groups
    : [
        ...groups,
        {
          key: "homeless",
          name: "Archived or missing workspace",
          drafts: homeless,
          sessions: [],
        },
      ];
};
