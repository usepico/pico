import * as Schema from "effect/Schema";
import { TitlesApi } from "@usepico/titles/api";
import type { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import type { Mark } from "@usepico/unread/api";
import {
  type Draft,
  type DraftTitle,
  draftTitle,
  isBlank,
  isSending,
  noWorkspace,
} from "@usepico/ui/client";
import { Workspace, WorkspaceId } from "@usepico/workspaces/api";

export const SessionLists = Schema.Struct({
  workspaces: Schema.Array(
    Schema.Struct({ workspace: Workspace, sessions: Schema.Array(SessionId) }),
  ),
  children: Schema.Array(Schema.Struct({ parent: SessionId, child: SessionId })),
  titles: TitlesApi.actions.list.output,
  unplaced: Schema.Array(SessionId),
});
export type SessionLists = typeof SessionLists.Type;

// A new session that pico's lists do not have yet. A workspace of null is shown in No workspace, whether
// the draft chose none or has not chosen yet.
export const DraftNode = Schema.Struct({
  id: SessionId,
  workspace: Schema.NullOr(WorkspaceId),
  name: Schema.String,
  sending: Schema.Boolean,
});
export type DraftNode = typeof DraftNode.Type;

interface SessionNode {
  readonly id: SessionId;
  readonly title: string;
}

export interface SessionGroup {
  readonly key: string;
  readonly name: string;
  readonly drafts: ReadonlyArray<DraftNode>;
  readonly sessions: ReadonlyArray<SessionNode>;
}

// The titles of the drafts, and of messages that left their draft for a session, without those of sessions
// the lists have a title of, or a key typed in one would draw every row again.
export const DraftTitles = Schema.Array(
  Schema.Struct({ session: SessionId, title: Schema.String }),
);
export type DraftTitles = typeof DraftTitles.Type;

export const untitled = "New session";

type Titles = ReadonlyMap<SessionId, DraftTitle>;

// The title of a message on its way stays after its draft, until the lists have one for the session or the
// session is gone.
export const titlesAfter = (
  before: { readonly titles: Titles; readonly lists: SessionLists | null },
  {
    drafts,
    lists,
    gone,
  }: {
    readonly drafts: ReadonlyArray<Draft>;
    readonly lists: SessionLists | null;
    readonly gone: ReadonlySet<SessionId>;
  },
): Titles => {
  const titleIn = (from: SessionLists | null, id: SessionId) =>
    from?.titles.find(({ session }) => session === id)?.title;
  const isOver = (id: SessionId) => {
    const title = titleIn(lists, id);
    return title === undefined
      ? gone.has(id) || titleIn(before.lists, id) !== undefined
      : title !== null;
  };
  const kept = new Map(
    [...before.titles].filter(
      ([id, { sending }]) =>
        sending !== null && !isOver(id) && !drafts.some(({ earlier }) => earlier?.includes(id)),
    ),
  );
  for (const draft of drafts) kept.set(draft.session, draftTitle(draft, kept.get(draft.session)));
  return kept;
};

export const titlesMissingIn = (lists: SessionLists | null, titles: Titles): DraftTitles => {
  const titled = new Set(
    lists?.titles.flatMap(({ session, title }) => (title === null ? [] : [session])),
  );
  return [...titles].flatMap(([session, { title }]) =>
    title === null || titled.has(session) ? [] : [{ session, title }],
  );
};

export const unplacedKey = "unplaced";

const isListed = ({ workspaces, titles, unplaced }: SessionLists, { id, workspace }: DraftNode) =>
  titles.some(({ session }) => session === id) &&
  (workspaces.some((each) => each.sessions.includes(id)) ||
    (workspace === null
      ? unplaced.includes(id)
      : !workspaces.some((each) => each.workspace.id === workspace)));

// The drafts to show as rows, newest first. One that moves to a workspace pico has just made stays where it
// was until the next list of workspaces. One on its way loses its start and then its message before the
// lists have its session, so a row shown before stays until they do, or until its session is gone.
export const draftNodes = (
  before: ReadonlyArray<DraftNode>,
  {
    drafts,
    titles,
    lists,
    listed,
    gone,
  }: {
    readonly drafts: ReadonlyArray<Draft>;
    readonly titles: Titles;
    readonly lists: SessionLists | null;
    // Whether the workspaces of lists came since before was made.
    readonly listed: boolean;
    readonly gone: ReadonlySet<SessionId>;
  },
): ReadonlyArray<DraftNode> => {
  const isOpen = (id: WorkspaceId) =>
    lists?.workspaces.some(({ workspace }) => workspace.id === id);
  const shownIn = (session: SessionId, workspace: WorkspaceId | null) => {
    const last = before.find(({ id }) => id === session)?.workspace;
    return !listed &&
      workspace !== null &&
      last !== undefined &&
      (last === null || isOpen(last)) &&
      !isOpen(workspace)
      ? last
      : workspace;
  };
  const starting = drafts.flatMap((draft): ReadonlyArray<DraftNode> =>
    draft.start === null || isBlank(draft)
      ? []
      : [
          {
            id: draft.session,
            workspace: shownIn(
              draft.session,
              draft.start.workspace === noWorkspace ? null : draft.start.workspace,
            ),
            name: titles.get(draft.session)?.title ?? untitled,
            sending: isSending(draft),
          },
        ],
  );
  const started = before.filter((node) => {
    const draft = drafts.find(({ session }) => session === node.id);
    return (
      (draft === undefined ? node.sending : draft.start === null) &&
      !drafts.some(({ earlier }) => earlier?.includes(node.id)) &&
      !gone.has(node.id) &&
      (lists === null || !isListed(lists, node))
    );
  });
  return [...starting, ...started.map((node) => ({ ...node, sending: true }))].toSorted((a, b) =>
    a.id < b.id ? 1 : -1,
  );
};

export const treeOf = (
  lists: SessionLists,
  { rows, titles }: { readonly rows: ReadonlyArray<DraftNode>; readonly titles: DraftTitles },
) => {
  const { workspaces, children } = lists;
  const titleOf = new Map(lists.titles.map(({ session, title }) => [session, title]));
  const draftTitleOf = new Map(titles.map(({ session, title }) => [session, title]));
  const isChild = new Set(children.map(({ child }) => child));
  const unlisted = rows.filter((node) => !isListed(lists, node));
  const groups = workspaces.map(({ workspace, sessions: ids }): SessionGroup => ({
    key: workspace.id,
    name: workspace.name,
    drafts: unlisted.filter((node) => node.workspace === workspace.id),
    sessions: ids.flatMap((id) => {
      const title = titleOf.get(id);
      return title === undefined || isChild.has(id)
        ? []
        : [{ id, title: title ?? draftTitleOf.get(id) ?? untitled }];
    }),
  }));
  const homeless = unlisted.filter(
    (node) =>
      node.workspace !== null &&
      !workspaces.some(({ workspace }) => workspace.id === node.workspace),
  );
  const unplaced = unlisted.filter((node) => node.workspace === null && !titleOf.has(node.id));
  // A session sent in no workspace is one of pico's lists before the window has confirmed it there, which takes
  // a second, so it shows as a session and not as a draft that says Sending.
  const unplacedSessions = [
    ...lists.unplaced,
    ...unlisted.flatMap((node) =>
      node.workspace === null && titleOf.has(node.id) && !lists.unplaced.includes(node.id)
        ? [node.id]
        : [],
    ),
  ].flatMap((id) => {
    const title = titleOf.get(id);
    return title === undefined
      ? []
      : [{ id, title: title === null ? (draftTitleOf.get(id) ?? untitled) : title }];
  });
  return [
    { key: unplacedKey, name: "No workspace", drafts: unplaced, sessions: unplacedSessions },
    ...groups,
    ...(homeless.length === 0
      ? []
      : [
          {
            key: "homeless",
            name: "Archived or missing workspace",
            drafts: homeless,
            sessions: [],
          },
        ]),
  ];
};

export const statesAsMarks = (
  states: typeof LoopApi.actions.states.output.Type,
): ReadonlyArray<{ readonly session: SessionId; readonly mark: Mark }> =>
  states.flatMap(({ session, needsUser, paused, running }) => {
    const mark: Mark | null = needsUser
      ? "needs you"
      : paused
        ? "paused"
        : running
          ? "running"
          : null;
    return mark === null ? [] : [{ session, mark }];
  });
